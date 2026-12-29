type Interval = { employeeId: string; startsAt: string; endsAt: string };

// Retain one conflicting interval per row. Only the server decides whether an
// assignment is possible. Touching endpoints are not an intersection.
export function shiftOverlaps<T extends Interval>(shifts: readonly T[]): Map<T, T> {
  const events = shifts.map(shift => ({ shift, start: Date.parse(shift.startsAt), end: Date.parse(shift.endsAt) }))
    .filter(({ shift, start, end }) => shift.employeeId && start < end)
    .sort((a, b) => a.start - b.start);
  const latest = new Map<string, typeof events[number]>();
  const pairs = new Map<T, T>();
  for (const event of events) {
    const { shift, start, end } = event;
    const previous = latest.get(shift.employeeId);
    if (previous && start < previous.end) {
      pairs.set(shift, previous.shift);
      if (!pairs.has(previous.shift)) pairs.set(previous.shift, shift);
    }
    if (!previous || previous.end < end) latest.set(shift.employeeId, event);
  }
  return pairs;
}
