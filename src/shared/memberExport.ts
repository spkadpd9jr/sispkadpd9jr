export const EMPTY_WORK_UNIT_FILTER = '__EMPTY__';

export interface MemberExportFilterable {
  unit_id: number;
  unit_name: string;
  work_unit?: string | null;
  membership_status?: string;
  full_name?: string;
  internal_code?: string;
  official_number_placeholder?: string | null;
  job_position?: string | null;
  kedudukan?: string | null;
  birth_date?: string | null;
}

export function extractDistinctWorkUnits(
  members: Array<{ work_unit?: string | null }>
): { values: string[]; hasEmpty: boolean } {
  const byLower = new Map<string, string>();
  let hasEmpty = false;

  for (const m of members) {
    const clean = (m.work_unit || '').trim().replace(/\s+/g, ' ');
    if (!clean) {
      hasEmpty = true;
      continue;
    }
    const key = clean.toLowerCase();
    if (!byLower.has(key)) {
      byLower.set(key, clean);
    }
  }

  const values = Array.from(byLower.values()).sort((a, b) =>
    a.localeCompare(b, 'id', { sensitivity: 'base' })
  );
  return { values, hasEmpty };
}

export function filterMembersForExport<T extends MemberExportFilterable>(
  members: T[],
  opts: {
    unitId?: number | null;
    workUnit?: string | null;
    q?: string | null;
  }
): T[] {
  const targetUnitId = opts.unitId && opts.unitId > 0 ? opts.unitId : null;
  const targetWorkUnit = (opts.workUnit || '').trim();
  const qLower = (opts.q || '').trim().toLowerCase();

  return members.filter((m) => {
    if (targetUnitId !== null && Number(m.unit_id) !== targetUnitId) {
      return false;
    }
    if (targetWorkUnit) {
      const mWork = (m.work_unit || '').trim().replace(/\s+/g, ' ');
      if (targetWorkUnit === EMPTY_WORK_UNIT_FILTER) {
        if (mWork !== '') return false;
      } else if (mWork.toLowerCase() !== targetWorkUnit.toLowerCase()) {
        return false;
      }
    }
    if (qLower) {
      const haystack = [
        m.full_name || '',
        m.internal_code || '',
        m.official_number_placeholder || '',
        m.unit_name || '',
        m.job_position || '',
        m.kedudukan || '',
        m.work_unit || '',
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(qLower)) {
        return false;
      }
    }
    return true;
  });
}

export function formatBirthDateDDMMYYYY(raw?: string | null): string {
  const clean = (raw || '').trim();
  if (!clean) return '';
  const iso = clean.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) {
    return `${iso[3]}-${iso[2]}-${iso[1]}`;
  }
  const dmy = clean.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (dmy) {
    return `${dmy[1].padStart(2, '0')}-${dmy[2].padStart(2, '0')}-${dmy[3]}`;
  }
  return clean;
}

function toDisplayTitleCase(text: string): string {
  return text
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => {
      if (/^\d+$/.test(word)) return word;
      if (word.startsWith('(') && word.endsWith(')')) {
        const inner = word.slice(1, -1);
        return `(${inner.charAt(0).toUpperCase()}${inner.slice(1).toLowerCase()})`;
      }
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    })
    .join(' ');
}

export function buildNominatifHeader(
  unitLabel?: string | null,
  unitType?: 'DPD' | 'DPC' | null
): { title: string; subtitle: string } {
  const clean = (unitLabel || '').trim().replace(/\s+/g, ' ');
  if (!clean) {
    return {
      title: 'NOMINATIF ANGGOTA SPKA DPD 9 JEMBER',
      subtitle: 'Serikat Pekerja Kereta Api (SPKA) - Dewan Pimpinan Daerah 9 Jember',
    };
  }

  const upper = clean.toUpperCase();
  if (upper.startsWith('DPC') || unitType === 'DPC') {
    const areaRaw = clean.replace(/^DPC[\s\-_:]*/i, '').trim();
    const areaTitle = areaRaw ? toDisplayTitleCase(areaRaw) : clean;
    const unitCodeTitle = upper.startsWith('DPC') ? upper : `DPC ${upper}`;
    return {
      title: `NOMINATIF ANGGOTA SPKA ${unitCodeTitle}`,
      subtitle: `Serikat Pekerja Kereta Api (SPKA) - Dewan Pimpinan Cabang ${areaTitle}`,
    };
  }

  if (upper.startsWith('DPD') || unitType === 'DPD') {
    const areaRaw = clean.replace(/^DPD[\s\-_:]*/i, '').trim();
    const areaTitle = areaRaw ? toDisplayTitleCase(areaRaw) : clean;
    const unitCodeTitle = upper.startsWith('DPD') ? upper : `DPD ${upper}`;
    return {
      title: `NOMINATIF ANGGOTA SPKA ${unitCodeTitle}`,
      subtitle: `Serikat Pekerja Kereta Api (SPKA) - Dewan Pimpinan Daerah ${areaTitle}`,
    };
  }

  return {
    title: `NOMINATIF ANGGOTA SPKA ${upper}`,
    subtitle: `Serikat Pekerja Kereta Api (SPKA) - ${toDisplayTitleCase(clean)}`,
  };
}

function upperUnderscoreSegment(text: string): string {
  return text
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
}

export function buildMemberExportFilename(opts: {
  unitLabel?: string | null;
  workUnit?: string | null;
}): string {
  const parts = ['DAFTAR_DATA_ANGGOTA_SPKA'];
  const unitClean = (opts.unitLabel || '').trim();
  const unitSegment = unitClean ? upperUnderscoreSegment(unitClean) : 'DPD_9_JEMBER';
  if (unitSegment) {
    parts.push(unitSegment);
  }
  if (opts.workUnit && opts.workUnit.trim()) {
    const workSegment =
      opts.workUnit === EMPTY_WORK_UNIT_FILTER
        ? 'TANPA_UNIT_KERJA'
        : upperUnderscoreSegment(opts.workUnit);
    if (workSegment) {
      parts.push(workSegment);
    }
  }
  return `${parts.join('_')}.xlsx`;
}
