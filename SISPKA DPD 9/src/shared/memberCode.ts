export interface MemberCodeCandidate {
  id: number;
  internal_code: string;
  official_number_placeholder?: string | null;
  full_name?: string;
}

export function normalizeMemberNumber(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().replace(/\s+/g, ' ');
  return trimmed.length > 0 ? trimmed : null;
}

export function getMemberDisplayCode(member: {
  internal_code: string;
  official_number_placeholder?: string | null;
}): string {
  return normalizeMemberNumber(member.official_number_placeholder) ?? member.internal_code;
}

export function findDuplicateMemberCode<T extends MemberCodeCandidate>(
  candidate: string | null | undefined,
  members: T[],
  excludeMemberId?: number | null
): T | null {
  const normalized = normalizeMemberNumber(candidate);
  if (!normalized) return null;
  const target = normalized.toUpperCase();

  for (const m of members) {
    if (excludeMemberId != null && m.id === excludeMemberId) continue;
    const existingOfficial = normalizeMemberNumber(m.official_number_placeholder);
    const existingInternal = normalizeMemberNumber(m.internal_code);
    if (
      (existingOfficial && existingOfficial.toUpperCase() === target) ||
      (existingInternal && existingInternal.toUpperCase() === target)
    ) {
      return m;
    }
  }
  return null;
}
