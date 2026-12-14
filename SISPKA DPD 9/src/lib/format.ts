export function formatRupiah(amount: number): string {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(amount || 0);
}

export function formatTanggal(dateStr?: string | null): string {
  if (!dateStr) return '—';
  const normalized = dateStr.includes('T') || dateStr.includes(' ') ? dateStr : `${dateStr}T00:00:00`;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return dateStr;
  return new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(d);
}

function parseTimestampToDate(dateStr: string): Date {
  const trimmed = dateStr.trim();
  // PostgreSQL stores UTC timestamps via to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')
  // without a trailing 'Z'. Convert space-separated naive timestamps to explicit UTC ISO format
  // so browsers display them in the device's local timezone (e.g. WIB/WITA/WIT).
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(trimmed)) {
    return new Date(`${trimmed.replace(' ', 'T')}Z`);
  }
  return new Date(trimmed);
}

export function formatTanggalWaktu(
  dateStr?: string | null,
  options?: { showSeconds?: boolean; showTimeZone?: boolean }
): string {
  if (!dateStr) return '—';
  const d = parseTimestampToDate(dateStr);
  if (Number.isNaN(d.getTime())) return dateStr;
  return new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    ...(options?.showSeconds ? { second: '2-digit' } : {}),
    ...(options?.showTimeZone ? { timeZoneName: 'short' } : {}),
  }).format(d);
}

export function statusLabel(status: string): string {
  const map: Record<string, string> = {
    draft: 'Draf',
    diajukan: 'Diajukan',
    menunggu_persetujuan: 'Menunggu Persetujuan',
    disetujui: 'Disetujui',
    terjadwal: 'Terjadwal',
    terbit: 'Terbit',
    ditolak: 'Ditolak',
    diarsipkan: 'Diarsipkan',
    belum_dibuka: 'Belum Dibuka',
    aktif: 'Aktif',
    ditutup: 'Ditutup',
    dibatalkan: 'Dibatalkan',
    baru: 'Baru',
    ditinjau: 'Ditinjau',
    diproses: 'Diproses',
    menunggu_informasi: 'Menunggu Informasi',
    selesai: 'Selesai',
    tercatat: 'Tercatat (Internal)',
    disetujui_publik: 'Disetujui Publik',
    perlu_tindak_lanjut: 'Perlu Tindak Lanjut',
    dijadwalkan: 'Dijadwalkan',
    berlangsung: 'Berlangsung',
    terbuka: 'Terbuka',
    dikerjakan: 'Dikerjakan',
    calon: 'Calon Anggota',
    nonaktif: 'Nonaktif',
    demisioner: 'Demisioner',
    placeholder: 'Placeholder',
  };
  return map[status] || status;
}
