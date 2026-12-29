import assert from 'node:assert/strict';
import test from 'node:test';
import { checkInOpensAt, shiftInterval, gapSummary, addDays, emptyShiftReason, positionPay, revisionsAt, scheduleDay } from './schedule-context.ts';
import { applyPreset, newPositionDraft, positionPayload, revisionDraft } from './schedule-draft.ts';
import { shiftOverlaps } from './shift-overlaps.ts';

const date = '2027-01-04';
const rev = { version: 1, effectiveFrom: date, archived: false };
const empty = { from: date, shifts: [], coverage: [], warnings: [] };
const pay = {
  capabilities: { canReadRates: true, canReadTeamFund: true },
  versions: [
    { ...rev, scope: 'contour', scopeId: 'day', terms: { ratePolicyType: 'monthly_fixed', baseAmount: 95000 } },
  ],
  teamFunds: [
    { ...rev, monthlyAmount: 120000, allocations: [{ positionId: 'office', contourId: 'day', monthlyAmount: 84000 }] },
  ],
};

test('separate a future schedule, a day off, an unassigned shift and an incomplete template', () => {
  assert.equal(emptyShiftReason(empty, []), 'График ещё не задан');
  assert.match(emptyShiftReason({ ...empty, from: '2026-12-31' }, [{ revisions: [rev] }]), /04\.01\.2027/);
  const rest = { ...empty, coverage: [{ required: 0 }] };
  assert.match(emptyShiftReason(rest, []), /выходной/);
  assert.match(emptyShiftReason({ ...rest, warnings: [{ code: 'ANCHOR_REQUIRED' }] }, []), /начало цикла/);
  assert.match(emptyShiftReason({ ...empty, coverage: [{ required: 3 }] }, []), /без назначений/);
  assert.equal(emptyShiftReason({ ...empty, shifts: [{}] }, []), null);
  assert.equal(addDays('2026-12-31', 4), date);
});

test('same-day revision precedence, archive and future dates', () => {
  const update = { ...rev, version: 2 };
  const future = { ...rev, effectiveFrom: '2027-02-01' };
  const p = { revisions: [update, rev, future] };
  assert.deepEqual(revisionsAt(p, date), { active: update, next: future });
  assert.equal(revisionsAt({ revisions: [rev, { ...update, archived: true }] }, date).active, undefined);
});

test('only the position allocation is displayed, never the monthly base or total team fund', () => {
  const amount = positionPay(pay, 'office', 'day', date).replace(/\s/g, '');
  assert.equal(amount, '84000₽вмесяцнапозицию');
  assert.match(positionPay(pay, 'other', 'day', date), /не распределён/);
  assert.doesNotMatch(positionPay(pay, 'office', 'day', '2026-12-31'), /₽/);
  assert.doesNotMatch(positionPay(pay, 'office', null, date), /₽/);
  for (const key of ['canReadRates', 'canReadTeamFund']) {
    assert.doesNotMatch(
      positionPay({ ...pay, capabilities: { ...pay.capabilities, [key]: false } }, 'office', 'day', date),
      /₽/,
    );
  }
});

test('dated terms precede catalog entries and cancelled terms are skipped', () => {
  const policy = { ...pay.versions[0], terms: { ratePolicyType: 'daily_rate', baseAmount: 700, summerAmount: 900 } };
  const catalog = { ...rev, isActive: true, dailyRate: 500 };
  const withDaily = { ...pay, versions: [policy, { ...pay.versions[0], version: 2, cancelledAt: date }] };
  assert.match(positionPay(withDaily, 'office', 'day', date, catalog), /700.*900/);
  assert.match(positionPay({ ...pay, versions: [] }, 'office', 'day', date, catalog), /500/);
  assert.doesNotMatch(positionPay(null, 'office', 'day', date, catalog), /500/);
});

test('rotation offsets do not set headcount or create assignments', () => {
  for (const [pattern, offsets] of [
    ['2/2', [0, 2]],
    ['1/3', [0, 1, 2, 3]],
    ['3/3', [0, 3]],
    ['2/2-single', [0]],
  ]) {
    const draft = applyPreset(
      { ...newPositionDraft(), name: 'Зал', effectiveDate: date, anchorDate: date, requiredPerShift: '3' },
      pattern,
    );
    const plan = positionPayload(draft);
    assert.deepEqual(
      plan.groups.map((g) => g.offsetDays),
      offsets,
    );
    assert.equal(plan.headcount, null);
    assert.ok(plan.groups.every((g) => !g.assignments.length));
    const edit = revisionDraft(plan.clientKey, plan, new Map());
    assert.equal(positionPayload({ ...edit, effectiveDate: date }).template.kind, 'cycle');
    assert.equal(positionPayload({ ...edit, effectiveDate: date, cycle: [true, false, true] }).template.kind, 'custom');
  }
});

test('night shift, duplicate exceptions, overlapping assignment ranges and touching shifts', () => {
  const draft = { ...newPositionDraft(), name: 'Зал', effectiveDate: date };
  Object.assign(draft.groups[0].intervals[0], { start: '22:00', end: '06:00' });
  assert.throws(() => positionPayload(draft), /полночь|следующий день/);
  draft.groups[0].intervals[0].nextDay = true;
  assert.equal(positionPayload(draft).groups[0].timeRanges[0].endDayOffset, 1);
  assert.throws(() => positionPayload({ ...draft, exceptions: [{ date }, { date }] }), /дважды/);
  const a = { employeeId: '1', startDate: date, endDate: '2027-01-06' };
  draft.groups[0].assignments = [a, { ...a, startDate: '2027-01-06' }];
  assert.throws(() => positionPayload(draft), /Пересекаются/);
  const shift = { employeeId: '1', startsAt: date + 'T22:00+03:00', endsAt: '2027-01-05T06:00+03:00' };
  assert.equal(shiftOverlaps([shift, { ...shift, startsAt: shift.endsAt, endsAt: '2027-01-05T09:00+03:00' }]).size, 0);
  assert.equal(shiftOverlaps([shift, { ...shift, startsAt: '2027-01-05T05:30+03:00' }]).size, 2);
});

test('night conflicts use adjacent dates but only today can enter the attendance queue', () => {
  const previous = addDays(date, -1), next = addDays(date, 1);
  const shift = (operationDate, start, end) => ({ operationDate, employeeId: 'A', startsAt: start, endsAt: end });
  const dawn = shift(date, date+'T06:00+03:00', date+'T08:00+03:00');
  const night = shift(date, date+'T22:00+03:00', next+'T02:00+03:00');
  const shifts = [
    shift(previous, previous+'T23:00+03:00', date+'T07:00+03:00'), dawn, night,
    shift(next, next+'T01:00+03:00', next+'T09:00+03:00'),
  ];
  const preview = { from: previous, to: next, shifts, coverage: [{ date }, { date: next }], warnings: [{ date: previous }, { code: 'general' }, { date }] };
  const today = scheduleDay(preview, date);
  assert.deepEqual(today.shifts, [dawn, night]);
  assert.deepEqual(today.coverage, [{ date }]);
  assert.deepEqual(today.warnings, [{ code: 'general' }, { date }]);
  assert.equal(today.from, today.to);
  const conflicts = shiftOverlaps(preview.shifts);
  assert.equal(conflicts.get(today.shifts[0]), shifts[0]);
  assert.equal(conflicts.get(today.shifts[1]), shifts[3]);
});

test('shift times and coverage gaps use Moscow time across calendar boundaries', () => {
  const gap = { startsAt: '2026-12-29T05:00:00Z', endsAt: '2026-12-29T06:00:00Z', uncovered: 1 };
  assert.equal(gapSummary({ intervals: [gap], uncovered: 1 }), '08:00 — 09:00 · не хватает 1 чел.');
  assert.equal(shiftInterval({ startsAt: '2026-12-31T19:00:00Z', endsAt: '2027-01-01T04:00:00Z' }), '22:00 — 07:00 следующего дня');
  assert.equal(gapSummary({ intervals: [gap, { ...gap, uncovered: 2 }], uncovered: 2 }), 'не хватает до 2 чел.');
});

test('early check-in boundary follows the server policy across Moscow midnight', () => {
  const startsAt = '2027-01-05T00:10:00+03:00';
  assert.equal(checkInOpensAt(startsAt, { advanceMinutes: 15 }), Date.parse('2027-01-04T20:55:00Z'));
  assert.equal(checkInOpensAt(startsAt, { advanceMinutes: 0 }), Date.parse(startsAt));
  assert.equal(checkInOpensAt(startsAt, undefined), 0);
});
