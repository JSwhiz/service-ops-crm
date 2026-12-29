// Dates on orders are calendar keys. Only timestamps need zone conversion.
const moscow = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Moscow',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function taskDay(value?: string | null): string | null {
  return value ? moscow.format(new Date(value)) : null;
}

type Page<T> = { items: T[]; totalPages: number };

// Use the same permission-aware registry for every page, including its
// secondary resource projections. Never return a partial result on failure.
export async function collectDashboardRows<T extends { id: string }>(
  load: (page: number) => Promise<T[] | Page<T>>,
): Promise<T[]> {
  const first = await load(1);
  if (Array.isArray(first)) return first;
  if (first.totalPages <= 1) return first.items;
  const rows = new Map(first.items.map((item) => [item.id, item]));
  for (let page = 2; page <= first.totalPages; page++) {
    const next = await load(page);
    const items = Array.isArray(next) ? next : next.items;
    for (const item of items) rows.set(item.id, item);
    if (!items.length) break;
  }
  return [...rows.values()];
}

const plural = new Intl.PluralRules('ru');
export function objectCount(count: number, active = false): string {
  const form = plural.select(count);
  const noun = form === 'one' ? 'объект' : form === 'few' ? 'объекта' : 'объектов';
  return [String(count), active ? (form === 'one' ? 'активный' : 'активных') : '', noun].filter(Boolean).join(' ');
}
