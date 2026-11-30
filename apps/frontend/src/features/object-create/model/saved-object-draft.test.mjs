import assert from 'node:assert/strict';
import test from 'node:test';

import { readSavedObjectDraft, removeSavedObjectDraft, saveObjectDraft } from './saved-object-draft.ts';
import { budgetMonthError, setupDraft, setupPayload } from '../../object-setup/model/setup-draft.ts';

const once = { category: 'windows', amount: '', period: 'once', monthlyAllocation: null, plannedOccurrences: '', notes: '', targetMonth: '', label: 'Мойка витрин' };

test('a one-off plan requires a valid month and names the affected article', () => {
  assert.equal(budgetMonthError(once), 'Укажите месяц для разовой статьи «Мойка витрин».');
  for (const month of ['1899-12', '2026-00', '2026-13', '2026-1', ' 2026-11']) {
    assert.match(budgetMonthError({ ...once, targetMonth: month }), /Мойка витрин/);
  }
  for (const month of ['1900-01', '2026-11', '9999-12']) {
    assert.equal(budgetMonthError({ ...once, targetMonth: month }), null);
  }
});

test('changing periodicity keeps the draft but omits its old month from the request', () => {
  const monthly = { ...once, period: 'monthly', targetMonth: '2026-11' };
  assert.equal(budgetMonthError(monthly), null);
  const setup = { ...setupDraft(), budgets: [monthly] };
  assert.equal(setupPayload(setup, { canEditBudgets: true }).budgets[0].targetMonth, null);
  assert.equal(setupPayload(setup, { canEditBudgets: false }).budgets, undefined);
  assert.equal(monthly.targetMonth, '2026-11');
});

test('an incomplete draft round-trips and is scoped to its authenticated owner', () => {
  const values = new Map();
  const storage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  };
  const draft = { form: { name: '' }, setup: { ...setupDraft(), budgets: [once] } };
  saveObjectDraft(storage, 'owner', draft);
  saveObjectDraft(storage, 'other', { form: { name: 'Другая форма' } });
  assert.deepEqual(readSavedObjectDraft(storage, 'owner'), draft);
  assert.deepEqual(readSavedObjectDraft(storage, 'other'), { form: { name: 'Другая форма' } });
  removeSavedObjectDraft(storage, 'owner');
  assert.equal(readSavedObjectDraft(storage, 'owner'), null);
  assert.ok(readSavedObjectDraft(storage, 'other'));
  assert.equal(readSavedObjectDraft({ getItem: () => '{' }, 'owner'), null);
});
