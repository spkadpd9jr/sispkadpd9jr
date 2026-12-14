export type UnitType = 'DPD' | 'DPC';
export type PeriodStatus = 'draft' | 'aktif' | 'selesai';
export type ContentType = 'berita' | 'publikasi' | 'kegiatan';
export type ContentVisibility = 'publik' | 'internal';
export type ContentStatus =
  | 'draft'
  | 'diajukan'
  | 'menunggu_persetujuan'
  | 'disetujui'
  | 'terjadwal'
  | 'terbit'
  | 'ditolak'
  | 'diarsipkan';

export type PublicationMode = 'direct' | 'approval';
export type DpcPolicyAuthority = 'dpd_only' | 'dpd_or_dpc_designated';

export type ElectionVoterScope = 'anggota' | 'pengurus' | 'anggota_dan_pengurus';
export type ElectionVoterSelectionMode = 'semua' | 'anggota_terpilih';
export type ElectionStatus = 'belum_dibuka' | 'aktif' | 'ditutup' | 'dibatalkan';
export type ElectionResultsVisibility = 'panitia_only' | 'voters_after_close' | 'internal_all_after_close';

export type SubmissionCategory = 'aspirasi' | 'pengaduan' | 'saran_organisasi';
export type SubmissionStatus =
  | 'baru'
  | 'ditinjau'
  | 'diproses'
  | 'menunggu_informasi'
  | 'selesai'
  | 'ditutup';

export type FinanceTxType = 'pemasukan' | 'pengeluaran';
export type FinanceApprovalStatus = 'tercatat' | 'disetujui_publik';

export type LetterDirection = 'masuk' | 'keluar';
export type DocumentClassification = 'biasa' | 'terbatas' | 'rahasia';
export type CorrespondenceFollowUp = 'perlu_tindak_lanjut' | 'diproses' | 'selesai' | 'diarsipkan';
export type CorrespondenceRecipientMode = 'arsip' | 'eksternal' | 'dpc' | 'pengurus' | 'anggota';

export type MeetingType = 'internal' | 'terbuka';
export type MeetingStatus = 'dijadwalkan' | 'berlangsung' | 'selesai' | 'dibatalkan';
export type ActionItemStatus = 'terbuka' | 'dikerjakan' | 'selesai';

export interface RoleAssignmentSummary {
  roleCode: string;
  roleName: string;
  unitId: number | null;
  unitCode: string | null;
  unitName: string | null;
  unitType: UnitType | null;
  isApproverOfficial: boolean;
}

export interface AuthUser {
  id: number;
  username: string;
  email: string | null;
  status: 'diundang' | 'aktif' | 'nonaktif';
  memberId: number | null;
  memberName: string | null;
  primaryUnitId: number | null;
  primaryUnitName: string | null;
  mustChangePassword: boolean;
  avatarDataUrl?: string | null;
  roles: RoleAssignmentSummary[];
  permissions: string[];
}

export interface OrganizationalUnit {
  id: number;
  code: string;
  name: string;
  unit_type: UnitType;
  parent_unit_id: number | null;
  status: string;
  is_public_visible: number;
  is_dummy: number;
  address_placeholder: string | null;
  contact_placeholder: string | null;
  description: string | null;
}

export interface LeadershipPeriod {
  id: number;
  name: string;
  start_date: string;
  end_date: string;
  status: PeriodStatus;
  notes: string | null;
  is_placeholder: number;
  unit_id?: number;
  unit_name?: string;
  unit_type?: UnitType;
  unit_code?: string;
}
