import type { CommandItem } from './global-command-registry';

const RECENT_KEY_PREFIX = 'service-ops-command-recent-v3';
export const MAX_RECENT_ITEMS = 8;

export type RecentEntityType =
  | 'object'
  | 'one_time_order'
  | 'task'
  | 'employee'
  | 'candidate'
  | 'counterparty'
  | 'inventory_item'
  | 'equipment_unit';

export interface StoredRecentRef {
  type: RecentEntityType;
  id: string;
}

const ENTITY_ROUTES: Array<{
  type: RecentEntityType;
  pattern: RegExp;
}> = [
  { type: 'object', pattern: /^\/objects\/([0-9a-f-]{36})(?:\/|$)/i },
  { type: 'one_time_order', pattern: /^\/one-time-orders\/([0-9a-f-]{36})(?:\/|$)/i },
  { type: 'task', pattern: /^\/tasks\/([0-9a-f-]{36})(?:\/|$)/i },
  { type: 'employee', pattern: /^\/employees\/([0-9a-f-]{36})(?:\/|$)/i },
  { type: 'candidate', pattern: /^\/candidates\/([0-9a-f-]{36})(?:\/|$)/i },
  { type: 'counterparty', pattern: /^\/counterparties\/([0-9a-f-]{36})(?:\/|$)/i },
  { type: 'inventory_item', pattern: /^\/inventory\/([0-9a-f-]{36})(?:\/|$)/i },
  { type: 'equipment_unit', pattern: /^\/equipment\/([0-9a-f-]{36})(?:\/|$)/i },
];

// Match ResolveRecentSearchDto before sending local history. One malformed
// reference would otherwise invalidate the entire request, including valid rows.
export function isResolvableRecent(ref: StoredRecentRef): boolean {
  return ENTITY_ROUTES.some(route => route.type === ref.type)
    && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(ref.id);
}

function storageKey(userId: string): string {
  return `${RECENT_KEY_PREFIX}:${userId}`;
}

export function parseRecentEntityPath(pathname: string): StoredRecentRef | null {
  for (const route of ENTITY_ROUTES) {
    const match = pathname.match(route.pattern);
    if (match?.[1]) return { type: route.type, id: match[1] };
  }
  return null;
}

export function readRecentRefs(userId: string | undefined): StoredRecentRef[] {
  if (typeof window === 'undefined' || !userId) return [];

  try {
    const parsed = JSON.parse(window.localStorage.getItem(storageKey(userId)) ?? '[]') as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is StoredRecentRef =>
        Boolean(
          item &&
          typeof item === 'object' &&
          'type' in item &&
          'id' in item &&
          typeof item.type === 'string' &&
          typeof item.id === 'string',
        ),
      )
      .slice(0, MAX_RECENT_ITEMS);
  } catch {
    return [];
  }
}

export function recordRecentRef(
  userId: string | undefined,
  ref: StoredRecentRef | null | undefined,
): void {
  if (typeof window === 'undefined' || !userId || !ref) return;

  const current = readRecentRefs(userId).filter(
    (entry) => entry.type !== ref.type || entry.id !== ref.id,
  );
  const next = [ref, ...current].slice(0, MAX_RECENT_ITEMS);
  try {
    window.localStorage.setItem(storageKey(userId), JSON.stringify(next));
  } catch {
    // A blocked or full local store must never prevent navigation.
  }
}

export function recordRecentPath(
  userId: string | undefined,
  pathname: string,
): void {
  recordRecentRef(userId, parseRecentEntityPath(pathname));
}

export function recordRecentCommand(
  userId: string | undefined,
  item: CommandItem,
): void {
  if (item.kind !== 'entity') return;
  recordRecentPath(userId, item.href);
}
