import assert from 'node:assert/strict';
import test from 'node:test';
import { shiftOverlaps } from '../src/features/object-scheduling/model/shift-overlaps.ts';

const row = (startsAt, endsAt, employeeId = 'a') => ({ employeeId, startsAt, endsAt });
const night = row('2026-12-15T22:00:00+03:00', '2026-12-16T07:00:00+03:00');
const dawn = row('2026-12-16T03:00:00Z', '2026-12-16T08:00:00Z');

test('night shift crossing midnight, out of order and different offsets', () => {
  const input = Object.freeze([dawn, night]);
  const result = shiftOverlaps(input);
  assert.equal(result.get(night), dawn);
  assert.equal(result.get(dawn), night);
});

test('same employee may end and start at the same instant', () => {
  assert.equal(shiftOverlaps([night, { ...dawn, startsAt: night.endsAt }]).size, 0);
});

test('different employees, zero duration and unavailable times are ignored', () => {
  assert.equal(shiftOverlaps([night, { ...dawn, employeeId: 'b' }, row(dawn.startsAt, dawn.startsAt), row('', '')]).size, 0);
});

test('nested intervals do not mask a later intersection', () => {
  const short = row('2026-12-16T00:00:00Z', '2026-12-16T01:00:00Z');
  const result = shiftOverlaps([short, night, dawn]);
  assert.equal(result.size, 3);
  assert.equal(result.get(dawn), night);
});
