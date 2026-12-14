import type {
  ContentStatus,
  DpcPolicyAuthority,
  ElectionVoterScope,
  FinanceTxType,
  PublicationMode,
  RoleAssignmentSummary,
  UnitType,
} from '../shared/types';

export interface AccessContext {
  userId: number;
  permissions: string[];
  roles: RoleAssignmentSummary[];
}

export function hasPermission(ctx: AccessContext, permission: string): boolean {
  return ctx.permissions.includes(permission);
}

export function hasGlobalDpdScope(ctx: AccessContext): boolean {
  return ctx.roles.some(
    (r) =>
      r.roleCode === 'superadmin' ||
      r.roleCode === 'ketua_dpd' ||
      r.roleCode === 'wakil_ketua_dpd' ||
      r.roleCode === 'sekretaris_dpd' ||
      r.roleCode === 'bendahara_dpd' ||
      r.roleCode === 'pengurus_dpd' ||
      r.unitType === 'DPD'
  );
}

export function getAssignedUnitIds(ctx: AccessContext): number[] {
  const ids = new Set<number>();
  for (const r of ctx.roles) {
    if (r.unitId !== null) {
      ids.add(r.unitId);
    }
  }
  return Array.from(ids);
}

export function canAccessUnit(
  ctx: AccessContext,
  targetUnitId: number | null | undefined,
  requireDpdOnly = false
): boolean {
  if (hasGlobalDpdScope(ctx)) {
    return true;
  }
  if (requireDpdOnly || targetUnitId == null) {
    return false;
  }
  return getAssignedUnitIds(ctx).includes(targetUnitId);
}

export function resolveInitialContentStatus(
  intent: 'draft' | 'publish',
  policyMode: PublicationMode,
  scheduledAt?: string | null
): ContentStatus {
  if (intent === 'draft') {
    return 'draft';
  }
  if (policyMode === 'approval') {
    return 'menunggu_persetujuan';
  }
  if (scheduledAt && new Date(scheduledAt).getTime() > Date.now()) {
    return 'terjadwal';
  }
  return 'terbit';
}

export function resolveEditedContentStatus(params: {
  currentStatus: ContentStatus;
  intent: 'keep' | 'draft' | 'publish';
  visibility: 'publik' | 'internal';
  policyMode: PublicationMode;
  scheduledAt?: string | null;
}): ContentStatus {
  if (params.intent === 'draft') {
    return 'draft';
  }
  if (params.intent === 'keep') {
    return params.currentStatus;
  }
  if (params.visibility === 'internal') {
    return 'terbit';
  }
  return resolveInitialContentStatus('publish', params.policyMode, params.scheduledAt);
}

export function canUserApproveContent(
  ctx: AccessContext,
  allowedOfficialRoles: string[],
  unitType: UnitType,
  dpcAuthority: DpcPolicyAuthority,
  contentUnitId: number
): boolean {
  if (!hasPermission(ctx, 'content:approve')) {
    return false;
  }
  const userRoleCodes = ctx.roles.map((r) => r.roleCode);
  const hasAllowedOfficial = userRoleCodes.some((code) => allowedOfficialRoles.includes(code));
  if (hasAllowedOfficial) {
    return true;
  }
  if (unitType === 'DPC' && dpcAuthority === 'dpd_or_dpc_designated') {
    return ctx.roles.some(
      (r) => r.unitId === contentUnitId && r.roleCode === 'pengurus_dpc'
    );
  }
  return false;
}

export interface LedgerEntryInput {
  txType: FinanceTxType;
  amount: number;
  approvalStatus?: 'tercatat' | 'disetujui_publik';
}

export interface LedgerSummary {
  totalIncome: number;
  totalExpense: number;
  balance: number;
  transactionCount: number;
}

export function computeLedgerSummary(
  entries: LedgerEntryInput[],
  openingBalance = 0
): LedgerSummary {
  let totalIncome = 0;
  let totalExpense = 0;
  for (const item of entries) {
    if (!Number.isFinite(item.amount) || item.amount <= 0) {
      continue;
    }
    if (item.txType === 'pemasukan') {
      totalIncome += item.amount;
    } else if (item.txType === 'pengeluaran') {
      totalExpense += item.amount;
    }
  }
  return {
    totalIncome,
    totalExpense,
    balance: openingBalance + totalIncome - totalExpense,
    transactionCount: entries.length,
  };
}

export function validateTransactionAmount(amount: unknown): { ok: true; value: number } | { ok: false; error: string } {
  const num = typeof amount === 'number' ? amount : Number(amount);
  if (!Number.isFinite(num) || num <= 0) {
    return { ok: false, error: 'Nominal transaksi harus lebih besar dari 0.' };
  }
  if (num > 1_000_000_000_000) {
    return { ok: false, error: 'Nominal transaksi melebihi batas wajar sistem.' };
  }
  return { ok: true, value: Math.round(num) };
}

export const FINANCE_MODIFY_GLOBAL_ROLES = new Set([
  'superadmin',
  'ketua_dpd',
  'bendahara_dpd',
]);

export const FINANCE_MODIFY_DPC_ROLES = new Set([
  'ketua_dpc',
  'bendahara_dpc',
]);

export function canUserModifyFinanceTransaction(
  ctx: AccessContext,
  targetUnitId: number | null | undefined,
  action: 'update' | 'delete'
): boolean {
  const requiredPerm = action === 'update' ? 'finance:update' : 'finance:delete';
  if (!hasPermission(ctx, requiredPerm)) {
    return false;
  }
  if (targetUnitId == null) {
    return false;
  }
  const hasGlobalModifier = ctx.roles.some((r) => FINANCE_MODIFY_GLOBAL_ROLES.has(r.roleCode));
  if (hasGlobalModifier) {
    return true;
  }
  return ctx.roles.some(
    (r) => FINANCE_MODIFY_DPC_ROLES.has(r.roleCode) && r.unitId === targetUnitId
  );
}

export const FINANCE_APPROVE_GLOBAL_ROLES = new Set([
  'superadmin',
  'ketua_dpd',
  'bendahara_dpd',
]);

export function canUserApprovePublicFinance(
  ctx: AccessContext,
  targetUnitId: number | null | undefined
): boolean {
  if (!hasPermission(ctx, 'finance:approve_public')) {
    return false;
  }
  if (targetUnitId == null) {
    return false;
  }
  const hasGlobalApprover = ctx.roles.some((r) => FINANCE_APPROVE_GLOBAL_ROLES.has(r.roleCode));
  if (hasGlobalApprover) {
    return true;
  }
  return ctx.roles.some((r) => r.roleCode === 'ketua_dpc' && r.unitId === targetUnitId);
}

export function isVoterGroupEligibleForScope(
  voterGroup: 'anggota' | 'pengurus',
  scope: ElectionVoterScope
): boolean {
  if (scope === 'anggota_dan_pengurus') return true;
  return voterGroup === scope;
}

export function sanitizeSubmissionForAuditOrPublic(input: {
  ticketCode: string;
  category: string;
  isAnonymous: boolean;
  status: string;
  submitterUserId?: number | null;
  submitterContactNote?: string | null;
}) {
  return {
    ticketCode: input.ticketCode,
    category: input.category,
    isAnonymous: input.isAnonymous,
    status: input.status,
    // Strictly never expose submitterUserId or contact note in anonymous mode
    hasReporterIdentity: !input.isAnonymous && input.submitterUserId != null,
  };
}

export function formatLetterNumberPattern(
  pattern: string,
  params: {
    seq: number;
    unitCode: string;
    directionCode: 'SM' | 'SK';
    month: number;
    year: number;
  }
): string {
  const romanMonths = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];
  const seqStr = String(params.seq).padStart(3, '0');
  const monthRoman = romanMonths[Math.max(0, Math.min(11, params.month - 1))];
  return pattern
    .replace(/\{NO\}/g, seqStr)
    .replace(/\{UNIT\}/g, params.unitCode)
    .replace(/\{JENIS\}/g, params.directionCode)
    .replace(/\{BLN_ROMAWI\}/g, monthRoman)
    .replace(/\{BLN\}/g, String(params.month).padStart(2, '0'))
    .replace(/\{THN\}/g, String(params.year));
}

export const PUBLIC_CONTENT_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
]);

export function isAllowedPublicContentImageMime(mimeType: string | null | undefined): boolean {
  if (!mimeType) return false;
  return PUBLIC_CONTENT_IMAGE_MIME_TYPES.has(mimeType.toLowerCase().trim());
}

export function buildPublicMediaUrl(
  attachmentId: number | null | undefined,
  mimeType: string | null | undefined
): string | null {
  if (!attachmentId || !isAllowedPublicContentImageMime(mimeType)) {
    return null;
  }
  return `/api/public/media/${attachmentId}`;
}

export interface SelectiveMemberCandidate {
  memberId: number;
  userId: number | null;
  userStatus: string | null;
  isPengurus: boolean;
}

export function resolveSelectedVoterTargets(
  selectedMemberIds: number[],
  candidates: SelectiveMemberCandidate[]
): {
  eligibleUsers: Array<{ userId: number; voterGroup: 'anggota' | 'pengurus' }>;
  missingAccountMemberIds: number[];
} {
  const selectedSet = new Set(selectedMemberIds);
  const seenUsers = new Set<number>();
  const eligibleUsers: Array<{ userId: number; voterGroup: 'anggota' | 'pengurus' }> = [];
  const missingAccountMemberIds: number[] = [];

  for (const cand of candidates) {
    if (!selectedSet.has(cand.memberId)) continue;
    if (cand.userId != null && cand.userStatus === 'aktif') {
      if (!seenUsers.has(cand.userId)) {
        seenUsers.add(cand.userId);
        eligibleUsers.push({
          userId: cand.userId,
          voterGroup: cand.isPengurus ? 'pengurus' : 'anggota',
        });
      }
    } else {
      missingAccountMemberIds.push(cand.memberId);
    }
  }

  return { eligibleUsers, missingAccountMemberIds };
}

export interface CorrespondenceRecipientRow {
  recipient_kind: 'dpc' | 'pengurus' | 'anggota';
  unit_id: number | null;
  member_id: number | null;
  user_id: number | null;
}

export function isCorrespondenceRecipientMatch(
  viewer: { userId: number; memberId: number | null; unitIds: number[] },
  recipients: CorrespondenceRecipientRow[]
): boolean {
  const unitSet = new Set(viewer.unitIds);
  return recipients.some((r) => {
    if (r.user_id !== null && r.user_id === viewer.userId) {
      return true;
    }
    if (viewer.memberId !== null && r.member_id !== null && r.member_id === viewer.memberId) {
      return true;
    }
    if (r.recipient_kind === 'dpc' && r.unit_id !== null && unitSet.has(r.unit_id)) {
      return true;
    }
    return false;
  });
}

export function cleanPlaceholderLabel(label: string): string {
  return label.replace(/\s*\(Placeholder(?:\s+Jabatan)?\)\s*/gi, ' ').trim();
}

export interface SubmissionAccessRow {
  targetUnitId: number | null;
  targetUnitType: UnitType | null;
  assignedToUserId: number | null;
  submitterUserId?: number | null;
  isAnonymous?: boolean;
}

export function canUserManageSubmission(
  ctx: AccessContext,
  sub: Pick<SubmissionAccessRow, 'targetUnitId' | 'targetUnitType'>
): boolean {
  if (!hasPermission(ctx, 'submissions:manage')) {
    return false;
  }
  const roleCodes = ctx.roles.map((r) => r.roleCode);
  if (roleCodes.includes('superadmin')) {
    return true;
  }
  const hasGlobalPetugas = ctx.roles.some(
    (r) => r.roleCode === 'petugas_aspirasi' && (r.unitId === null || r.unitType === 'DPD')
  );
  if (hasGlobalPetugas) {
    return true;
  }
  const isDpdReceiver = ctx.roles.some(
    (r) =>
      r.unitType === 'DPD' &&
      ['ketua_dpd', 'sekretaris_dpd', 'wakil_ketua_dpd', 'pengurus_dpd'].includes(r.roleCode)
  );
  if (isDpdReceiver && (sub.targetUnitType === 'DPD' || sub.targetUnitId === null)) {
    return true;
  }
  if (sub.targetUnitId !== null) {
    return ctx.roles.some((r) => r.unitId === sub.targetUnitId);
  }
  return false;
}

export function canUserViewSubmission(ctx: AccessContext, sub: SubmissionAccessRow): boolean {
  if (canUserManageSubmission(ctx, sub)) {
    return true;
  }
  if (hasPermission(ctx, 'submissions:view_assigned') && sub.assignedToUserId === ctx.userId) {
    return true;
  }
  if (!sub.isAnonymous && sub.submitterUserId === ctx.userId) {
    return true;
  }
  return false;
}

export function canUserHandleSubmission(
  ctx: AccessContext,
  sub: Pick<SubmissionAccessRow, 'targetUnitId' | 'targetUnitType' | 'assignedToUserId'>
): boolean {
  if (canUserManageSubmission(ctx, sub)) {
    return true;
  }
  if (hasPermission(ctx, 'submissions:view_assigned') && sub.assignedToUserId === ctx.userId) {
    return true;
  }
  return false;
}

export interface ValidateCorrespondenceInput {
  direction: 'masuk' | 'keluar';
  recipientMode?: 'arsip' | 'eksternal' | 'dpc' | 'pengurus' | 'anggota';
  body?: string;
  counterparty?: string;
  recipientUnitIds?: number[];
  recipientUserIds?: number[];
  recipientMemberIds?: number[];
}

export type ValidateCorrespondenceResult =
  | {
      ok: true;
      mode: 'archive';
      effectiveRecipientMode: 'arsip';
      shouldSendToRecipients: false;
      effectiveBody: string;
    }
  | {
      ok: true;
      mode: 'send';
      effectiveRecipientMode: 'eksternal' | 'dpc' | 'pengurus' | 'anggota';
      shouldSendToRecipients: true;
      effectiveBody: string;
    }
  | {
      ok: false;
      error: string;
    };

export function validateCorrespondenceSubmission(
  input: ValidateCorrespondenceInput
): ValidateCorrespondenceResult {
  const trimmedBody = (input.body || '').trim();

  // Arsip Dokumen (direction === 'masuk') does not require selecting recipients
  if (input.direction === 'masuk') {
    return {
      ok: true,
      mode: 'archive',
      effectiveRecipientMode: 'arsip',
      shouldSendToRecipients: false,
      effectiveBody: trimmedBody || 'Dokumen diarsipkan langsung ke riwayat arsip.',
    };
  }

  // Kirim Surat (direction === 'keluar') requires Isi Surat + explicit recipient selection
  if (trimmedBody.length < 5) {
    return { ok: false, error: 'Isi surat wajib diisi minimal 5 karakter untuk pengiriman surat.' };
  }

  const mode = input.recipientMode;
  if (!mode || mode === 'arsip') {
    return { ok: false, error: 'Pilih salah satu tujuan atau penerima surat.' };
  }

  if (mode === 'eksternal') {
    if (!input.counterparty || input.counterparty.trim().length < 2) {
      return { ok: false, error: 'Tujuan / penerima eksternal wajib diisi minimal 2 karakter.' };
    }
  } else if (mode === 'dpc') {
    if (!input.recipientUnitIds || input.recipientUnitIds.length === 0) {
      return { ok: false, error: 'Pilih minimal satu unit DPC penerima surat.' };
    }
  } else if (mode === 'pengurus') {
    if (!input.recipientUserIds || input.recipientUserIds.length === 0) {
      return { ok: false, error: 'Pilih minimal satu pengurus penerima surat.' };
    }
  } else if (mode === 'anggota') {
    if (!input.recipientMemberIds || input.recipientMemberIds.length === 0) {
      return { ok: false, error: 'Pilih minimal satu anggota terdaftar penerima surat.' };
    }
  }

  return {
    ok: true,
    mode: 'send',
    effectiveRecipientMode: mode,
    shouldSendToRecipients: true,
    effectiveBody: trimmedBody,
  };
}
