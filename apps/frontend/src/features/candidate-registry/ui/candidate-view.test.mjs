import test from 'node:test';
import assert from 'node:assert/strict';
import { candidateView, priorityAssignment, responseDeadline } from './candidate-view.ts';

const first = { manager: { id: 'a' }, responseDueAt: '2026-12-29T18:15:00Z' };
const second = { manager: { id: 'b' }, responseDueAt: '2026-12-29T21:15:00Z' };
test('manager starts with personal assignments and can switch to all or archive', () => {
  assert.equal(candidateView(null, true, false, '', '').scope, 'mine');
  assert.equal(candidateView('all', true, false, '', '').scope, 'all');
  assert.equal(candidateView(null, true, true, '', '').scope, 'all');
  assert.equal(candidateView(null, false, false, '', '').scope, 'all');
});
test('mine + overdue restricts the assignment in the server query', () => {
  assert.deepEqual(candidateView('mine', true, false, '', 'overdue', 'b'), {scope:'mine',managerUserId:'b'});
  assert.equal(candidateView('all', true, false, '', 'overdue', 'b').managerUserId, undefined);
  assert.equal(candidateView(null, true, false, 'a', 'overdue', 'b').managerUserId, 'a');
});
test('one visible deadline always belongs to the displayed manager', () => {
  assert.equal(priorityAssignment([first,second], 'b'), second);
  assert.equal(priorityAssignment([second,first]), first);
  assert.equal(priorityAssignment([{...first, firstRespondedAt:'2026-12-29T18:00:00Z'}, second]), second);
  assert.equal(priorityAssignment([]), undefined);
});
test('an answer takes precedence and an exact deadline is overdue in Moscow', () => {
  const now = new Date(first.responseDueAt);
  assert.equal(responseDeadline(first, now), 'Просрочено · 21:15');
  assert.match(responseDeadline(second, now), /30 .*00:15/);
  assert.equal(responseDeadline({...first, firstRespondedAt:now.toISOString()}, now), 'Ответ получен');
});
