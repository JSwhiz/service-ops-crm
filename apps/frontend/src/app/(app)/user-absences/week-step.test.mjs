import test from 'node:test';
import assert from 'node:assert/strict';
import { weekStep } from './week-step.ts';

test('short week across New Year remains inside each loaded month', () => {
  assert.deepEqual(weekStep(2026, 12, 27, 1), { date: '2027-01-01', month: '2027-01', start: -4 });
  assert.equal(weekStep(2027, 1, -4, -1).date, '2026-12-31');
  assert.equal(weekStep(2027, 1, -4, 1).date, '2027-01-04');
  assert.equal(weekStep(2027, 1, 3, -1).date, '2027-01-01');
});

test('February boundaries and a month starting on Monday', () => {
  assert.equal(weekStep(2024, 3, -4, -1).date, '2024-02-29');
  assert.equal(weekStep(2026, 3, -6, -1).date, '2026-02-28');
  assert.equal(weekStep(2026, 6, 0, -1).date, '2026-05-31');
  assert.equal(weekStep(2026, 6, 0, 1).date, '2026-06-08');
});
