export type PeriodIndicatorColor = 'green' | 'yellow' | 'red' | 'neutral';

export interface PeriodRemainingIndicator {
  color: PeriodIndicatorColor;
  dotClass: string;
  badgeClass: string;
  label: string;
  remainingDays: number;
}

export function getPeriodRemainingIndicator(
  endDate: string,
  now: Date = new Date()
): PeriodRemainingIndicator {
  const parts = endDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
    return {
      color: 'neutral',
      dotClass: 'bg-slate-400',
      badgeClass: 'bg-slate-50 text-slate-700 border-slate-200',
      label: 'Tanggal tidak valid',
      remainingDays: 0,
    };
  }

  const [year, month, day] = parts;
  const endUtc = Date.UTC(year, month - 1, day);
  const nowUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const remainingDays = Math.ceil((endUtc - nowUtc) / (1000 * 60 * 60 * 24));

  if (remainingDays < 0) {
    return {
      color: 'red',
      dotClass: 'bg-red-600',
      badgeClass: 'bg-red-50 text-red-700 border-red-200',
      label: 'Masa berakhir',
      remainingDays,
    };
  }

  if (remainingDays < 90) {
    return {
      color: 'red',
      dotClass: 'bg-red-600',
      badgeClass: 'bg-red-50 text-red-700 border-red-200',
      label: remainingDays === 0 ? 'Berakhir hari ini' : `Sisa < 3 bulan (${remainingDays} hari)`,
      remainingDays,
    };
  }

  if (remainingDays < 180) {
    const months = Math.max(3, Math.ceil(remainingDays / 30));
    return {
      color: 'yellow',
      dotClass: 'bg-amber-400',
      badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
      label: `Sisa < 6 bulan (~${months} bln)`,
      remainingDays,
    };
  }

  if (remainingDays > 365) {
    const years = Math.floor(remainingDays / 365);
    const remMonths = Math.floor((remainingDays % 365) / 30);
    const durationText = remMonths > 0 ? `${years} thn ${remMonths} bln` : `${years} thn+`;
    return {
      color: 'green',
      dotClass: 'bg-emerald-500',
      badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      label: `Sisa > 1 tahun (${durationText})`,
      remainingDays,
    };
  }

  const months = Math.max(6, Math.round(remainingDays / 30));
  return {
    color: 'neutral',
    dotClass: 'bg-sky-500',
    badgeClass: 'bg-sky-50 text-sky-700 border-sky-200',
    label: `Sisa ~${months} bulan`,
    remainingDays,
  };
}
