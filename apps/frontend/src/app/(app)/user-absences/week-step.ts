/** Month-scoped responses split weeks at midnight on the first day of a month. */
export function weekStep(year: number, month: number, start: number, direction: -1 | 1) {
  const count = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const inside = direction === -1 ? start > 0 : start + 7 < count;
  const day = inside ? Math.max(1, start + direction * 7 + 1) : direction === -1 ? 0 : count + 1;
  const edge = new Date(Date.UTC(year, month - 1, day));
  const date = edge.toISOString().slice(0, 10);
  return {
    date,
    month: date.slice(0, 7),
    start: edge.getUTCDate() - 1 - (edge.getUTCDay() + 6) % 7,
  };
}
