import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPublicMediaUrl,
  canAccessUnit,
  canUserApproveContent,
  canUserApprovePublicFinance,
  canUserModifyFinanceTransaction,
  cleanPlaceholderLabel,
  computeLedgerSummary,
  formatLetterNumberPattern,
  isAllowedPublicContentImageMime,
  isCorrespondenceRecipientMatch,
  isVoterGroupEligibleForScope,
  resolveEditedContentStatus,
  resolveInitialContentStatus,
  resolveSelectedVoterTargets,
  validateCorrespondenceSubmission,
  validateTransactionAmount,
  type AccessContext,
} from './domainLogic';
import {
  findDuplicateMemberCode,
  getMemberDisplayCode,
  normalizeMemberNumber,
} from '../shared/memberCode';
import { getPeriodRemainingIndicator } from '../shared/periodStatus';
import {
  buildUnitCodeFromName,
  parseFlexibleDate,
  parseMemberSheetRows,
} from '../shared/memberImport';
import {
  buildMemberExportFilename,
  buildNominatifHeader,
  EMPTY_WORK_UNIT_FILTER,
  extractDistinctWorkUnits,
  filterMembersForExport,
  formatBirthDateDDMMYYYY,
} from '../shared/memberExport';
import { groupBoardItemsIntoTiers } from '../shared/orgHierarchy';

test('RBAC unit isolation blocks cross-DPC access for pengurus_dpc', () => {
  const dpcCtx: AccessContext = {
    userId: 10,
    permissions: ['members:view', 'finance:view'],
    roles: [
      {
        roleCode: 'pengurus_dpc',
        roleName: 'Pengurus DPC',
        unitId: 2,
        unitCode: 'DPC-01',
        unitName: 'DPC Contoh A',
        unitType: 'DPC',
        isApproverOfficial: false,
      },
    ],
  };

  assert.equal(canAccessUnit(dpcCtx, 2), true);
  assert.equal(canAccessUnit(dpcCtx, 3), false);
  assert.equal(canAccessUnit(dpcCtx, 1, true), false);
});

test('DPD role has global scope across units', () => {
  const dpdCtx: AccessContext = {
    userId: 2,
    permissions: ['members:view', 'content:approve'],
    roles: [
      {
        roleCode: 'sekretaris_dpd',
        roleName: 'Sekretaris DPD',
        unitId: 1,
        unitCode: 'DPD-9-JEMBER',
        unitName: 'DPD 9 JEMBER',
        unitType: 'DPD',
        isApproverOfficial: true,
      },
    ],
  };

  assert.equal(canAccessUnit(dpdCtx, 2), true);
  assert.equal(canAccessUnit(dpdCtx, 3), true);
});

test('Publication policy resolves direct vs approval status correctly', () => {
  assert.equal(resolveInitialContentStatus('draft', 'direct'), 'draft');
  assert.equal(resolveInitialContentStatus('draft', 'approval'), 'draft');
  assert.equal(resolveInitialContentStatus('publish', 'direct'), 'terbit');
  assert.equal(resolveInitialContentStatus('publish', 'approval'), 'menunggu_persetujuan');
});

test('Edited content status preserves existing status on keep and respects policy on publish', () => {
  assert.equal(
    resolveEditedContentStatus({
      currentStatus: 'terbit',
      intent: 'keep',
      visibility: 'publik',
      policyMode: 'approval',
    }),
    'terbit'
  );
  assert.equal(
    resolveEditedContentStatus({
      currentStatus: 'terbit',
      intent: 'draft',
      visibility: 'publik',
      policyMode: 'direct',
    }),
    'draft'
  );
  assert.equal(
    resolveEditedContentStatus({
      currentStatus: 'draft',
      intent: 'publish',
      visibility: 'publik',
      policyMode: 'approval',
    }),
    'menunggu_persetujuan'
  );
  assert.equal(
    resolveEditedContentStatus({
      currentStatus: 'draft',
      intent: 'publish',
      visibility: 'internal',
      policyMode: 'approval',
    }),
    'terbit'
  );
});

test('Single designated DPD official can approve without collective quorum', () => {
  const wakilCtx: AccessContext = {
    userId: 5,
    permissions: ['content:approve'],
    roles: [
      {
        roleCode: 'wakil_ketua_dpd',
        roleName: 'Wakil Ketua DPD',
        unitId: 1,
        unitCode: 'DPD-9-JEMBER',
        unitName: 'DPD 9 JEMBER',
        unitType: 'DPD',
        isApproverOfficial: true,
      },
    ],
  };

  const allowed = ['ketua_dpd', 'wakil_ketua_dpd', 'sekretaris_dpd'];
  assert.equal(canUserApproveContent(wakilCtx, allowed, 'DPD', 'dpd_only', 1), true);
  assert.equal(canUserApproveContent(wakilCtx, ['ketua_dpd'], 'DPD', 'dpd_only', 1), false);
});

test('Ledger summary calculates income, expense, and balance accurately', () => {
  const summary = computeLedgerSummary(
    [
      { txType: 'pemasukan', amount: 1500000 },
      { txType: 'pengeluaran', amount: 450000 },
      { txType: 'pemasukan', amount: 250000 },
    ],
    100000
  );
  assert.equal(summary.totalIncome, 1750000);
  assert.equal(summary.totalExpense, 450000);
  assert.equal(summary.balance, 1400000);
  assert.equal(summary.transactionCount, 3);
});

test('Transaction amount validation rejects non-positive values', () => {
  assert.equal(validateTransactionAmount(0).ok, false);
  assert.equal(validateTransactionAmount(-5000).ok, false);
  assert.equal(validateTransactionAmount('abc').ok, false);
  const valid = validateTransactionAmount(75000);
  assert.equal(valid.ok, true);
  if (valid.ok) assert.equal(valid.value, 75000);
});

test('E-voting supports anggota and pengurus scopes accurately', () => {
  assert.equal(isVoterGroupEligibleForScope('anggota', 'anggota_dan_pengurus'), true);
  assert.equal(isVoterGroupEligibleForScope('pengurus', 'anggota_dan_pengurus'), true);
  assert.equal(isVoterGroupEligibleForScope('anggota', 'pengurus'), false);
  assert.equal(isVoterGroupEligibleForScope('pengurus', 'pengurus'), true);
});

test('Selective member voter resolution includes active accounts and tracks members without accounts', () => {
  const result = resolveSelectedVoterTargets(
    [101, 102, 103],
    [
      { memberId: 101, userId: 11, userStatus: 'aktif', isPengurus: false },
      { memberId: 102, userId: 12, userStatus: 'aktif', isPengurus: true },
      { memberId: 103, userId: null, userStatus: null, isPengurus: false },
      { memberId: 104, userId: 14, userStatus: 'aktif', isPengurus: false },
    ]
  );
  assert.deepEqual(result.eligibleUsers, [
    { userId: 11, voterGroup: 'anggota' },
    { userId: 12, voterGroup: 'pengurus' },
  ]);
  assert.deepEqual(result.missingAccountMemberIds, [103]);
});

test('Configurable letter number pattern formats correctly', () => {
  const formatted = formatLetterNumberPattern('{NO}/{JENIS}/{UNIT}/{BLN_ROMAWI}/{THN}', {
    seq: 12,
    unitCode: 'DPD-9-JBR',
    directionCode: 'SK',
    month: 12,
    year: 2026,
  });
  assert.equal(formatted, '012/SK/DPD-9-JBR/XII/2026');
});

test('Member display code prefers NIPP official number and falls back to internal code', () => {
  assert.equal(normalizeMemberNumber('   '), null);
  assert.equal(normalizeMemberNumber('  2026-001  '), '2026-001');
  assert.equal(
    getMemberDisplayCode({ internal_code: 'MBR-1234-ABCD', official_number_placeholder: '2026-001' }),
    '2026-001'
  );
  assert.equal(
    getMemberDisplayCode({ internal_code: 'MBR-1234-ABCD', official_number_placeholder: '   ' }),
    'MBR-1234-ABCD'
  );
  assert.equal(
    getMemberDisplayCode({ internal_code: 'MBR-1234-ABCD', official_number_placeholder: null }),
    'MBR-1234-ABCD'
  );
});

test('Duplicate member number check blocks identical NIPP case-insensitively and ignores current edited row', () => {
  const existing = [
    { id: 1, internal_code: 'MBR-1111-AAAA', official_number_placeholder: '2026-001', full_name: 'Anggota A' },
    { id: 2, internal_code: 'MBR-2222-BBBB', official_number_placeholder: null, full_name: 'Anggota B' },
  ];

  assert.equal(findDuplicateMemberCode('2026-001', existing)?.id, 1);
  assert.equal(findDuplicateMemberCode(' 2026-001 ', existing)?.id, 1);
  assert.equal(findDuplicateMemberCode('mbr-2222-bbbb', existing)?.id, 2);
  assert.equal(findDuplicateMemberCode('2026-001', existing, 1), null);
  assert.equal(findDuplicateMemberCode('2026-002', existing), null);
  assert.equal(findDuplicateMemberCode('', existing), null);
});

test('Public content media URL only exposes safe raster images', () => {
  assert.equal(isAllowedPublicContentImageMime('image/jpeg'), true);
  assert.equal(isAllowedPublicContentImageMime('image/png'), true);
  assert.equal(isAllowedPublicContentImageMime('image/webp'), true);
  assert.equal(isAllowedPublicContentImageMime('application/pdf'), false);
  assert.equal(isAllowedPublicContentImageMime('image/svg+xml'), false);
  assert.equal(buildPublicMediaUrl(42, 'image/png'), '/api/public/media/42');
  assert.equal(buildPublicMediaUrl(42, 'application/pdf'), null);
  assert.equal(buildPublicMediaUrl(null, 'image/png'), null);
});

test('Correspondence recipient matcher delivers to matching DPC, Pengurus user, or Anggota member', () => {
  const recipients = [
    { recipient_kind: 'dpc' as const, unit_id: 2, member_id: null, user_id: null },
    { recipient_kind: 'anggota' as const, unit_id: null, member_id: 50, user_id: 25 },
  ];
  assert.equal(
    isCorrespondenceRecipientMatch({ userId: 10, memberId: null, unitIds: [2] }, recipients),
    true
  );
  assert.equal(
    isCorrespondenceRecipientMatch({ userId: 25, memberId: 50, unitIds: [3] }, recipients),
    true
  );
  assert.equal(
    isCorrespondenceRecipientMatch({ userId: 99, memberId: 99, unitIds: [3] }, recipients),
    false
  );
});

test('Placeholder label cleaner strips (Placeholder) cleanly', () => {
  assert.equal(cleanPlaceholderLabel('Iuran / Kontribusi Internal (Placeholder)'), 'Iuran / Kontribusi Internal');
  assert.equal(cleanPlaceholderLabel('Kas Operasional Organisasi'), 'Kas Operasional Organisasi');
});

test('Correspondence validation handles Arsip Dokumen without recipients and enforces recipients for Kirim Surat', () => {
  const archiveRes = validateCorrespondenceSubmission({
    direction: 'masuk',
    recipientMode: 'dpc',
    body: '',
  });
  assert.equal(archiveRes.ok, true);
  if (archiveRes.ok) {
    assert.equal(archiveRes.mode, 'archive');
    assert.equal(archiveRes.effectiveRecipientMode, 'arsip');
    assert.equal(archiveRes.shouldSendToRecipients, false);
  }

  const missingRecipient = validateCorrespondenceSubmission({
    direction: 'keluar',
    recipientMode: 'dpc',
    body: 'Undangan rapat pleno DPD 9 Jember',
    recipientUnitIds: [],
  });
  assert.equal(missingRecipient.ok, false);

  const missingBody = validateCorrespondenceSubmission({
    direction: 'keluar',
    recipientMode: 'anggota',
    body: 'Hai',
    recipientMemberIds: [1],
  });
  assert.equal(missingBody.ok, false);

  const validSend = validateCorrespondenceSubmission({
    direction: 'keluar',
    recipientMode: 'anggota',
    body: 'Undangan resmi untuk anggota terdaftar DPD 9 Jember.',
    recipientMemberIds: [12],
  });
  assert.equal(validSend.ok, true);
  if (validSend.ok) {
    assert.equal(validSend.mode, 'send');
    assert.equal(validSend.effectiveRecipientMode, 'anggota');
    assert.equal(validSend.shouldSendToRecipients, true);
  }
});

test('Placeholder label cleaner strips both (Placeholder) and (Placeholder Jabatan)', () => {
  assert.equal(cleanPlaceholderLabel('Ketua DPD (Placeholder Jabatan)'), 'Ketua DPD');
  assert.equal(cleanPlaceholderLabel('Sekretaris DPD (Placeholder Jabatan)'), 'Sekretaris DPD');
  assert.equal(cleanPlaceholderLabel('DPC Wilayah Contoh A (Placeholder)'), 'DPC Wilayah Contoh A');
});

test('Public board hierarchy puts Ketua on top, then Wakil Ketua, then Sekretaris & Bendahara, then Pengurus Bidang', () => {
  const grouped = groupBoardItemsIntoTiers([
    { id: 1, positionTitle: 'Koordinator Bidang Advokasi', positionGroup: 'pengurus' },
    { id: 2, positionTitle: 'Bendahara DPD', positionGroup: 'bendahara' },
    { id: 3, positionTitle: 'Sekretaris DPD', positionGroup: 'sekretaris' },
    { id: 4, positionTitle: 'Ketua DPD', positionGroup: 'ketua' },
    { id: 5, positionTitle: 'Wakil Ketua DPD', positionGroup: 'wakil_ketua' },
  ]);

  assert.deepEqual(grouped.ketua.map((x) => x.positionTitle), ['Ketua DPD']);
  assert.deepEqual(grouped.wakilKetua.map((x) => x.positionTitle), ['Wakil Ketua DPD']);
  assert.deepEqual(grouped.sekretarisBendahara.map((x) => x.positionTitle), [
    'Sekretaris DPD',
    'Bendahara DPD',
  ]);
  assert.deepEqual(grouped.pengurus.map((x) => x.positionTitle), ['Koordinator Bidang Advokasi']);
});

test('Finance edit & delete access is restricted to superadmin, ketua DPD/DPC, and bendahara DPD/DPC', () => {
  const adminCtx: AccessContext = {
    userId: 1,
    permissions: ['finance:view', 'finance:create', 'finance:update', 'finance:delete'],
    roles: [{ roleCode: 'superadmin', roleName: 'Superadmin', unitId: 1, unitCode: 'DPD-9-JEMBER', unitName: 'DPD 9 JEMBER', unitType: 'DPD', isApproverOfficial: false }],
  };
  const bendaharaDpdCtx: AccessContext = {
    userId: 2,
    permissions: ['finance:view', 'finance:create', 'finance:update', 'finance:delete'],
    roles: [{ roleCode: 'bendahara_dpd', roleName: 'Bendahara DPD', unitId: 1, unitCode: 'DPD-9-JEMBER', unitName: 'DPD 9 JEMBER', unitType: 'DPD', isApproverOfficial: false }],
  };
  const ketuaDpcACtx: AccessContext = {
    userId: 3,
    permissions: ['finance:view', 'finance:update', 'finance:delete'],
    roles: [{ roleCode: 'ketua_dpc', roleName: 'Ketua DPC', unitId: 2, unitCode: 'DPC-A', unitName: 'DPC A', unitType: 'DPC', isApproverOfficial: false }],
  };
  const bendaharaDpcACtx: AccessContext = {
    userId: 4,
    permissions: ['finance:view', 'finance:create', 'finance:update', 'finance:delete'],
    roles: [{ roleCode: 'bendahara_dpc', roleName: 'Bendahara DPC', unitId: 2, unitCode: 'DPC-A', unitName: 'DPC A', unitType: 'DPC', isApproverOfficial: false }],
  };
  const pengurusDpdCtx: AccessContext = {
    userId: 5,
    permissions: ['finance:view', 'finance:create'],
    roles: [{ roleCode: 'pengurus_dpd', roleName: 'Pengurus DPD', unitId: 1, unitCode: 'DPD-9-JEMBER', unitName: 'DPD 9 JEMBER', unitType: 'DPD', isApproverOfficial: false }],
  };
  const pengurusDpcMisconfiguredCtx: AccessContext = {
    userId: 6,
    permissions: ['finance:view', 'finance:update', 'finance:delete'],
    roles: [{ roleCode: 'pengurus_dpc', roleName: 'Pengurus DPC', unitId: 2, unitCode: 'DPC-A', unitName: 'DPC A', unitType: 'DPC', isApproverOfficial: false }],
  };

  assert.equal(canUserModifyFinanceTransaction(adminCtx, 1, 'update'), true);
  assert.equal(canUserModifyFinanceTransaction(adminCtx, 2, 'delete'), true);
  assert.equal(canUserModifyFinanceTransaction(bendaharaDpdCtx, 1, 'update'), true);
  assert.equal(canUserModifyFinanceTransaction(bendaharaDpdCtx, 2, 'delete'), true);
  assert.equal(canUserModifyFinanceTransaction(ketuaDpcACtx, 2, 'update'), true);
  assert.equal(canUserModifyFinanceTransaction(ketuaDpcACtx, 1, 'update'), false);
  assert.equal(canUserModifyFinanceTransaction(ketuaDpcACtx, 3, 'delete'), false);
  assert.equal(canUserModifyFinanceTransaction(bendaharaDpcACtx, 2, 'delete'), true);
  assert.equal(canUserModifyFinanceTransaction(bendaharaDpcACtx, 1, 'delete'), false);
  assert.equal(canUserModifyFinanceTransaction(pengurusDpdCtx, 1, 'update'), false);
  assert.equal(canUserModifyFinanceTransaction(pengurusDpcMisconfiguredCtx, 2, 'update'), false);
});

test('Public finance approval allows global approvers and ketua_dpc strictly within own unit', () => {
  const adminCtx: AccessContext = {
    userId: 1,
    permissions: ['finance:approve_public'],
    roles: [{ roleCode: 'superadmin', roleName: 'Superadmin', unitId: 1, unitCode: 'DPD-9-JEMBER', unitName: 'DPD 9 JEMBER', unitType: 'DPD', isApproverOfficial: false }],
  };
  const bendaharaDpdCtx: AccessContext = {
    userId: 2,
    permissions: ['finance:approve_public'],
    roles: [{ roleCode: 'bendahara_dpd', roleName: 'Bendahara DPD', unitId: 1, unitCode: 'DPD-9-JEMBER', unitName: 'DPD 9 JEMBER', unitType: 'DPD', isApproverOfficial: false }],
  };
  const ketuaDpcACtx: AccessContext = {
    userId: 3,
    permissions: ['finance:approve_public'],
    roles: [{ roleCode: 'ketua_dpc', roleName: 'Ketua DPC', unitId: 2, unitCode: 'DPC-A', unitName: 'DPC A', unitType: 'DPC', isApproverOfficial: false }],
  };
  const bendaharaDpcACtx: AccessContext = {
    userId: 4,
    permissions: ['finance:view', 'finance:create', 'finance:update', 'finance:delete'],
    roles: [{ roleCode: 'bendahara_dpc', roleName: 'Bendahara DPC', unitId: 2, unitCode: 'DPC-A', unitName: 'DPC A', unitType: 'DPC', isApproverOfficial: false }],
  };

  assert.equal(canUserApprovePublicFinance(adminCtx, 1), true);
  assert.equal(canUserApprovePublicFinance(adminCtx, 2), true);
  assert.equal(canUserApprovePublicFinance(bendaharaDpdCtx, 2), true);
  assert.equal(canUserApprovePublicFinance(ketuaDpcACtx, 2), true);
  assert.equal(canUserApprovePublicFinance(ketuaDpcACtx, 1), false);
  assert.equal(canUserApprovePublicFinance(ketuaDpcACtx, 3), false);
  assert.equal(canUserApprovePublicFinance(bendaharaDpcACtx, 2), false);
});

test('Period remaining indicator returns green (>1 yr), neutral (6-12 mo), yellow (<6 mo), red (<3 mo or ended)', () => {
  const now = new Date('2026-12-12T00:00:00Z');
  assert.equal(getPeriodRemainingIndicator('2029-12-31', now).color, 'green');
  assert.equal(getPeriodRemainingIndicator('2027-09-01', now).color, 'neutral');
  assert.equal(getPeriodRemainingIndicator('2027-05-01', now).color, 'yellow');
  assert.equal(getPeriodRemainingIndicator('2027-02-01', now).color, 'red');
  assert.equal(getPeriodRemainingIndicator('2026-12-01', now).color, 'red');
});

test('Member import parser handles latest 8-column Nominatif format with Kedudukan, DD-MM-YYYY, and duplicate NIPP', () => {
  assert.equal(parseFlexibleDate('1 Agustus 1988'), '1988-08-01');
  assert.equal(parseFlexibleDate('14-05-1982'), '1982-05-14');
  assert.equal(parseFlexibleDate('01-Sep-82'), '1982-09-01');
  assert.equal(parseFlexibleDate('07-Apr-01'), '2001-04-07');
  assert.equal(parseFlexibleDate(''), null);
  assert.equal(buildUnitCodeFromName('DPC Ketapang'), 'DPC-KETAPANG');

  const parsed = parseMemberSheetRows([
    ['NOMINATIF ANGGOTA SPKA DPC PROBOLINGGO'],
    ['Serikat Pekerja Kereta Api (SPKA) - Dewan Pimpinan Cabang Probolinggo'],
    ['No', 'Nipp', 'Nama', 'Jabatan', 'Kedudukan', 'Unit Kerja', 'Tgl Lahir', 'DPC'],
    [1, '56553', 'INDRA DWI KUSUMA', 'PPKP', 'PUSDALOPKA', 'OPERASI', '14-05-1982', 'DPC Probolinggo'],
    [2, '56489', 'DAPITA PRASETIA', 'Satuan Kerja', 'Stasiun Ketapang', 'OPERASI ', '01-Sep-82', 'DPC Ketapang'],
    [3, '56553', 'DUPLIKAT UJI', 'Satuan Kerja', 'Depo', 'SARANA', '', 'DPC Probolinggo'],
    [4, '', '', '', '', '', '', ''],
  ]);

  assert.equal(parsed.headerRowIndex, 2);
  assert.equal(parsed.skippedBlankCount, 1);
  assert.equal(parsed.rows.length, 3);
  assert.equal(parsed.rows[0].kedudukan, 'PUSDALOPKA');
  assert.equal(parsed.rows[0].birth_date, '1982-05-14');
  assert.equal(parsed.rows[1].birth_date, '1982-09-01');
  assert.equal(parsed.rows[1].work_unit, 'OPERASI');
  assert.equal(parsed.rows[2].duplicateInFile, true);

  const invalid = parseMemberSheetRows([['Kolom A', 'Kolom B'], ['1', '2']]);
  assert.equal(invalid.headerRowIndex, -1);
});

test('Member Excel export builds Nominatif header, DD-MM-YYYY date, filters by DPC/Unit Kerja, and formats DAFTAR_DATA_ANGGOTA_SPKA filename', () => {
  assert.deepEqual(buildNominatifHeader('DPC Probolinggo', 'DPC'), {
    title: 'NOMINATIF ANGGOTA SPKA DPC PROBOLINGGO',
    subtitle: 'Serikat Pekerja Kereta Api (SPKA) - Dewan Pimpinan Cabang Probolinggo',
  });
  assert.deepEqual(buildNominatifHeader(null, null), {
    title: 'NOMINATIF ANGGOTA SPKA DPD 9 JEMBER',
    subtitle: 'Serikat Pekerja Kereta Api (SPKA) - Dewan Pimpinan Daerah 9 Jember',
  });
  assert.equal(formatBirthDateDDMMYYYY('1982-05-14'), '14-05-1982');

  const sampleMembers = [
    {
      id: 1,
      full_name: 'Indra Dwi Kusuma',
      internal_code: 'MBR-001',
      official_number_placeholder: '56553',
      unit_id: 2,
      unit_name: 'DPC Probolinggo',
      work_unit: 'OPERASI',
      job_position: 'PPKP',
      kedudukan: 'PUSDALOPKA',
      birth_date: '1982-05-14',
      membership_status: 'aktif',
    },
    {
      id: 2,
      full_name: 'Dapita Prasetia',
      internal_code: 'MBR-002',
      official_number_placeholder: '56489',
      unit_id: 2,
      unit_name: 'DPC Probolinggo',
      work_unit: 'sarana ',
      job_position: 'Satuan Kerja',
      kedudukan: 'Depo',
      birth_date: '1982-09-01',
      membership_status: 'nonaktif',
    },
    {
      id: 3,
      full_name: 'Siti Aminah',
      internal_code: 'MBR-004',
      official_number_placeholder: null,
      unit_id: 3,
      unit_name: 'DPC Jember',
      work_unit: '   ',
      job_position: 'Staf',
      kedudukan: 'Stasiun Jember',
      birth_date: '1990-01-15',
      membership_status: 'aktif',
    },
  ];

  const distinct = extractDistinctWorkUnits(sampleMembers);
  assert.deepEqual(distinct.values, ['OPERASI', 'sarana']);
  assert.equal(distinct.hasEmpty, true);

  assert.deepEqual(
    filterMembersForExport(sampleMembers, { unitId: 2 }).map((m) => m.id),
    [1, 2]
  );
  assert.deepEqual(
    filterMembersForExport(sampleMembers, { q: 'PUSDALOPKA' }).map((m) => m.id),
    [1]
  );
  assert.deepEqual(
    filterMembersForExport(sampleMembers, { workUnit: EMPTY_WORK_UNIT_FILTER }).map((m) => m.id),
    [3]
  );

  assert.equal(
    buildMemberExportFilename({ unitLabel: 'DPC Probolinggo' }),
    'DAFTAR_DATA_ANGGOTA_SPKA_DPC_PROBOLINGGO.xlsx'
  );
  assert.equal(
    buildMemberExportFilename({ unitLabel: 'DPC Ketapang', workUnit: 'OPERASI' }),
    'DAFTAR_DATA_ANGGOTA_SPKA_DPC_KETAPANG_OPERASI.xlsx'
  );
  assert.equal(
    buildMemberExportFilename({ unitLabel: '', workUnit: '' }),
    'DAFTAR_DATA_ANGGOTA_SPKA_DPD_9_JEMBER.xlsx'
  );
});
