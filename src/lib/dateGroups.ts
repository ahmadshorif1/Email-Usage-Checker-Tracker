export type AgeBucket = 'UNDER_1M' | 'M1_TO_M2' | 'M2_TO_M3' | 'OVER_3M' | 'UNKNOWN';
export type AgeFilter = 'ALL' | 'UNDER_1M' | 'M1_TO_M2' | 'M2_TO_M3' | 'OVER_3M';

const DAY_MS = 24 * 60 * 60 * 1000;

export const AGE_FILTER_OPTIONS: Array<{ id: AgeFilter; label: string }> = [
  { id: 'ALL', label: 'All Time' },
  { id: 'UNDER_1M', label: 'Under 1 Month' },
  { id: 'M1_TO_M2', label: '1–2 Months' },
  { id: 'M2_TO_M3', label: '2–3 Months' },
  { id: 'OVER_3M', label: '3+ Months' },
];

export function getAgeBucket(iso: string | undefined | null, nowMs: number = Date.now()): AgeBucket {
  if (!iso) return 'UNKNOWN';
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return 'UNKNOWN';
  const ageDays = Math.max(0, (nowMs - ts) / DAY_MS);
  if (ageDays < 30) return 'UNDER_1M';
  if (ageDays < 60) return 'M1_TO_M2';
  if (ageDays < 90) return 'M2_TO_M3';
  return 'OVER_3M';
}

export function getMonthKey(iso: string | undefined | null): string {
  if (!iso) return 'UNKNOWN';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'UNKNOWN';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export function formatMonthLabel(monthKey: string): string {
  if (!monthKey || monthKey === 'UNKNOWN') return 'Unknown Date';
  const parts = monthKey.split('-');
  if (parts.length !== 2) return monthKey;
  const year = Number(parts[0]);
  const monthIdx = Number(parts[1]) - 1;
  if (!Number.isFinite(year) || !Number.isFinite(monthIdx) || monthIdx < 0 || monthIdx > 11) {
    return monthKey;
  }
  return new Date(year, monthIdx, 1).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'long',
  });
}

export function countByAgeFilter<T>(
  items: T[],
  getTimestamp: (item: T) => string,
  nowMs: number = Date.now()
): Record<AgeFilter, number> {
  const counts: Record<AgeFilter, number> = {
    ALL: items.length,
    UNDER_1M: 0,
    M1_TO_M2: 0,
    M2_TO_M3: 0,
    OVER_3M: 0,
  };
  for (const item of items) {
    const bucket = getAgeBucket(getTimestamp(item), nowMs);
    if (bucket !== 'UNKNOWN') {
      counts[bucket] += 1;
    }
  }
  return counts;
}

export function buildMonthOptions<T>(
  items: T[],
  getTimestamp: (item: T) => string
): Array<{ key: string; label: string; count: number }> {
  const map = new Map<string, number>();
  for (const item of items) {
    const key = getMonthKey(getTimestamp(item));
    map.set(key, (map.get(key) || 0) + 1);
  }
  return Array.from(map.entries())
    .sort(([a], [b]) => {
      if (a === 'UNKNOWN') return 1;
      if (b === 'UNKNOWN') return -1;
      return b.localeCompare(a);
    })
    .map(([key, count]) => ({
      key,
      label: formatMonthLabel(key),
      count,
    }));
}

export function groupItemsByMonth<T>(
  items: T[],
  getTimestamp: (item: T) => string
): Array<{ key: string; label: string; items: T[] }> {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const key = getMonthKey(getTimestamp(item));
    const list = map.get(key);
    if (list) list.push(item);
    else map.set(key, [item]);
  }
  return Array.from(map.entries())
    .sort(([a], [b]) => {
      if (a === 'UNKNOWN') return 1;
      if (b === 'UNKNOWN') return -1;
      return b.localeCompare(a);
    })
    .map(([key, groupItems]) => ({
      key,
      label: formatMonthLabel(key),
      items: groupItems,
    }));
}
