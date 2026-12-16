export interface ParsedMemberImportRow {
  rowNumber: number;
  full_name: string;
  nipp: string;
  job_position: string;
  kedudukan: string;
  birth_date: string | null;
  birth_date_raw: string;
  work_unit: string;
  unit_dpc_name: string;
  duplicateInFile: boolean;
}

const MONTH_MAP: Record<string, number> = {
  jan: 1,
  januari: 1,
  january: 1,
  feb: 2,
  februari: 2,
  february: 2,
  mar: 3,
  maret: 3,
  march: 3,
  apr: 4,
  april: 4,
  mei: 5,
  may: 5,
  jun: 6,
  juni: 6,
  june: 6,
  jul: 7,
  juli: 7,
  july: 7,
  agu: 8,
  agt: 8,
  agustus: 8,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  okt: 10,
  oktober: 10,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  des: 12,
  desember: 12,
  dec: 12,
  december: 12,
};

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function expandTwoDigitYear(y: number): number {
  if (y >= 100) return y;
  return y <= 30 ? 2000 + y : 1900 + y;
}

function toIsoDate(year: number, month: number, day: number): string | null {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  if (year < 1920 || year > 2035 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) {
    return null;
  }
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

export function parseFlexibleDate(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;

  // Excel serial date number
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 10000 && raw < 100000) {
    const excelEpoch = Date.UTC(1899, 11, 30);
    const ms = excelEpoch + Math.round(raw) * 24 * 60 * 60 * 1000;
    const dt = new Date(ms);
    return toIsoDate(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
  }

  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return toIsoDate(raw.getFullYear(), raw.getMonth() + 1, raw.getDate());
  }

  const text = String(raw).trim().replace(/\s+/g, ' ');
  if (!text) return null;

  // ISO YYYY-MM-DD or YYYY/MM/DD
  let m = text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (m) {
    return toIsoDate(Number(m[1]), Number(m[2]), Number(m[3]));
  }

  // DD-MMM-YY or DD MMM YYYY (Indonesian & English month names)
  m = text.match(/^(\d{1,2})[\s\-/.]+([A-Za-z]+)[\s\-/.]+(\d{2,4})$/);
  if (m) {
    const day = Number(m[1]);
    const month = MONTH_MAP[m[2].toLowerCase()];
    const year = expandTwoDigitYear(Number(m[3]));
    if (month) {
      return toIsoDate(year, month, day);
    }
  }

  // DD/MM/YYYY or DD-MM-YYYY
  m = text.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})$/);
  if (m) {
    return toIsoDate(expandTwoDigitYear(Number(m[3])), Number(m[2]), Number(m[1]));
  }

  return null;
}

function normalizeHeader(cell: unknown): string {
  return String(cell ?? '')
    .trim()
    .toUpperCase()
    .replace(/\s*\/\s*/g, '/')
    .replace(/\s+/g, ' ');
}

function cleanCell(cell: unknown): string {
  if (cell === null || cell === undefined) return '';
  return String(cell).trim().replace(/\s+/g, ' ');
}

export function buildUnitCodeFromName(name: string): string {
  const slug = name
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 28);
  return slug || 'DPC-BARU';
}

export function parseMemberSheetRows(rawRows: unknown[][]): {
  headerRowIndex: number;
  rows: ParsedMemberImportRow[];
  skippedBlankCount: number;
} {
  let headerRowIndex = -1;
  let colName = -1;
  let colNipp = -1;
  let colJob = -1;
  let colKedudukan = -1;
  let colBirth = -1;
  let colWorkUnit = -1;
  let colDpc = -1;

  const scanLimit = Math.min(rawRows.length, 15);
  for (let i = 0; i < scanLimit; i++) {
    const row = rawRows[i];
    if (!Array.isArray(row)) continue;
    const headers = row.map(normalizeHeader);
    const nameIdx = headers.findIndex((h) => h === 'NAMA' || h === 'NAMA LENGKAP' || h === 'FULL NAME');
    if (nameIdx === -1) continue;

    const hasSecondSignal = headers.some((h) =>
      [
        'NIPP',
        'NO ANGGOTA',
        'NOMOR ANGGOTA',
        'ID ANGGOTA',
        'POSISI/JABATAN',
        'POSISI',
        'JABATAN',
        'KEDUDUKAN',
        'POSISI KEDUDUKAN',
        'TEMPAT KEDUDUKAN',
        'TGL LAHIR',
        'TANGGAL LAHIR',
        'UNIT',
        'UNIT KERJA',
        'UNIT DPC',
        'DPC',
      ].includes(h)
    );
    if (!hasSecondSignal) continue;

    headerRowIndex = i;
    colName = nameIdx;
    colNipp = headers.findIndex((h) => ['NIPP', 'NO ANGGOTA', 'NOMOR ANGGOTA', 'ID ANGGOTA'].includes(h));
    colJob = headers.findIndex((h) => ['JABATAN', 'POSISI/JABATAN', 'POSISI', 'JABATAN DINAS'].includes(h));
    colKedudukan = headers.findIndex((h) =>
      ['KEDUDUKAN', 'POSISI KEDUDUKAN', 'TEMPAT KEDUDUKAN', 'LOKASI KEDUDUKAN', 'KEDUDUKAN/LOKASI'].includes(h)
    );
    colBirth = headers.findIndex((h) => ['TGL LAHIR', 'TANGGAL LAHIR', 'TTL', 'BIRTH DATE'].includes(h));
    colWorkUnit = headers.findIndex((h) => ['UNIT KERJA', 'UNIT', 'BAGIAN', 'DINAS'].includes(h));
    colDpc = headers.findIndex((h) => ['DPC', 'UNIT DPC', 'CABANG', 'UNIT ORGANISASI'].includes(h));
    break;
  }

  if (headerRowIndex === -1 || colName === -1) {
    return { headerRowIndex: -1, rows: [], skippedBlankCount: 0 };
  }

  const rows: ParsedMemberImportRow[] = [];
  const seenNipp = new Set<string>();
  let skippedBlankCount = 0;

  for (let i = headerRowIndex + 1; i < rawRows.length; i++) {
    const raw = rawRows[i];
    if (!Array.isArray(raw)) {
      skippedBlankCount++;
      continue;
    }

    const fullName = cleanCell(raw[colName]);
    const nipp = colNipp >= 0 ? cleanCell(raw[colNipp]) : '';
    const jobPosition = colJob >= 0 ? cleanCell(raw[colJob]) : '';
    const kedudukan = colKedudukan >= 0 ? cleanCell(raw[colKedudukan]) : '';
    const birthRaw = colBirth >= 0 ? raw[colBirth] : null;
    const birthRawText = cleanCell(birthRaw);
    const workUnit = colWorkUnit >= 0 ? cleanCell(raw[colWorkUnit]) : '';
    const unitDpcName = colDpc >= 0 ? cleanCell(raw[colDpc]) : '';

    if (!fullName) {
      skippedBlankCount++;
      continue;
    }

    const nippKey = nipp.toUpperCase();
    const duplicateInFile = Boolean(nippKey && seenNipp.has(nippKey));
    if (nippKey) {
      seenNipp.add(nippKey);
    }

    rows.push({
      rowNumber: i + 1,
      full_name: fullName,
      nipp,
      job_position: jobPosition,
      kedudukan,
      birth_date: parseFlexibleDate(birthRaw),
      birth_date_raw: birthRawText,
      work_unit: workUnit,
      unit_dpc_name: unitDpcName,
      duplicateInFile,
    });
  }

  return { headerRowIndex, rows, skippedBlankCount };
}
