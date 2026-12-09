import assert from 'node:assert/strict';
import test from 'node:test';

import { classifyObjectRegistrySignal } from './object-registry-signal.ts';

const when = (time) => new Date(`2026-12-08T${time}:00+03:00`);
const absent = { objectId: 'object', attendanceSubmitted: false, attendanceRequired: true, dailyReportState: 'missing' };

test('attendance and report become signals at the existing Moscow cutoffs', () => {
  assert.equal(classifyObjectRegistrySignal(absent, when('08:29')).attendance, 'expected');
  assert.equal(classifyObjectRegistrySignal(absent, when('08:30')).attendance, 'missing');
  assert.equal(classifyObjectRegistrySignal(absent, when('16:59')).report, 'expected');
  assert.equal(classifyObjectRegistrySignal(absent, when('17:00')).report, 'missing');
});

test('a draft needs attention after deadline, while a published report with edits does not', () => {
  const draft = { ...absent, dailyReportState: 'draft' };
  assert.equal(classifyObjectRegistrySignal(draft, when('16:59')).reportNeedsAttention, false);
  assert.equal(classifyObjectRegistrySignal(draft, when('17:00')).reportNeedsAttention, true);
  assert.equal(classifyObjectRegistrySignal({ ...draft, dailyReportState: 'draft_after_submission' }, when('17:00')).reportNeedsAttention, false);
});

test('unavailable facts and non-working attendance are distinct from missing facts', () => {
  assert.deepEqual(classifyObjectRegistrySignal({ objectId: 'object' }, when('18:00')),
    { attendance: 'unavailable', report: 'unavailable', reportNeedsAttention: false });
  assert.equal(classifyObjectRegistrySignal({ ...absent, attendanceRequired: false }, when('18:00')).attendance, 'not_required');
});
