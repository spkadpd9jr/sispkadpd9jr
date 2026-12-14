export type BoardTier = 'ketua' | 'wakil_ketua' | 'sekretaris_bendahara' | 'pengurus';

export interface BoardStructureItem {
  id: number;
  positionTitle: string;
  positionGroup: string;
  displayName: string;
  unitId: number;
  unitName: string;
  unitType: 'DPD' | 'DPC' | string;
  periodName: string;
  isDummy: boolean;
  avatarDataUrl?: string | null;
}

export function classifyBoardHierarchy(
  item: Pick<BoardStructureItem, 'positionTitle' | 'positionGroup' | 'id'>
): { tier: BoardTier; rank: number } {
  const title = item.positionTitle.toLowerCase().trim();
  const group = (item.positionGroup || '').toLowerCase().trim();

  if (group === 'ketua') {
    return { tier: 'ketua', rank: 10 };
  }
  if (group === 'wakil_ketua') {
    return { tier: 'wakil_ketua', rank: 20 };
  }
  if (group === 'sekretaris' || group === 'sekretariat') {
    return { tier: 'sekretaris_bendahara', rank: 30 };
  }
  if (group === 'bendahara') {
    return { tier: 'sekretaris_bendahara', rank: 40 };
  }

  const isWakil = title.includes('wakil');
  const isKetuaBidang =
    title.includes('ketua bidang') || title.includes('koorbid') || title.includes('koordinator');
  const isKetua = title.includes('ketua') && !isWakil && !isKetuaBidang;
  const isSekretaris = title.includes('sekretaris');
  const isBendahara = title.includes('bendahara');

  if (isKetua) {
    return { tier: 'ketua', rank: 10 };
  }
  if (isWakil) {
    return { tier: 'wakil_ketua', rank: 20 };
  }
  if (isSekretaris) {
    return { tier: 'sekretaris_bendahara', rank: 30 };
  }
  if (isBendahara) {
    return { tier: 'sekretaris_bendahara', rank: 40 };
  }
  if (group === 'pimpinan') {
    return { tier: 'wakil_ketua', rank: 25 };
  }
  if (group === 'koorbid_roadmap' || isKetuaBidang) {
    return { tier: 'pengurus', rank: 50 };
  }
  return { tier: 'pengurus', rank: 60 };
}

export function groupBoardItemsIntoTiers<
  T extends Pick<BoardStructureItem, 'positionTitle' | 'positionGroup' | 'id'>,
>(
  items: T[]
): {
  ketua: T[];
  wakilKetua: T[];
  sekretarisBendahara: T[];
  pengurus: T[];
} {
  const sorted = [...items].sort((a, b) => {
    const ca = classifyBoardHierarchy(a);
    const cb = classifyBoardHierarchy(b);
    if (ca.rank !== cb.rank) return ca.rank - cb.rank;
    return a.id - b.id;
  });

  const ketua: T[] = [];
  const wakilKetua: T[] = [];
  const sekretarisBendahara: T[] = [];
  const pengurus: T[] = [];

  for (const item of sorted) {
    const { tier } = classifyBoardHierarchy(item);
    if (tier === 'ketua') {
      ketua.push(item);
    } else if (tier === 'wakil_ketua') {
      wakilKetua.push(item);
    } else if (tier === 'sekretaris_bendahara') {
      sekretarisBendahara.push(item);
    } else {
      pengurus.push(item);
    }
  }

  return { ketua, wakilKetua, sekretarisBendahara, pengurus };
}
