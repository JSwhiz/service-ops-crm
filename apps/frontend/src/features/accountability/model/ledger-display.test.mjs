import test from 'node:test';
import assert from 'node:assert/strict';
import { readMoney, ledgerSearch, ledgerTime } from './ledger-display.ts';

test('cash input accepts exact rubles and kopecks, including pasted Russian amounts', () => {
  for (const raw of ['12 345,60', '12345.6', '12345,60', '12 345,60', '12 345,60']) {
    assert.equal(readMoney(raw), 12345.6);
  }
  assert.equal(readMoney('0,01'), 0.01);
  assert.equal(readMoney('999999999999.99'), 999999999999.99);
});

test('reject ambiguous drafts before review, including overflow and sub-kopeck amounts', () => {
  for (const value of ['', '0', '-0.50', '1e4', '0,004', '3.555', '8,', '1 23', '125.0,1', '1000000000000']) {
    assert.equal(readMoney(value), null, value);
  }
});

test('ledger lookup handles dots, decimal commas, spaces and letter case', () => {
  assert.equal(ledgerSearch('12 345.60'), ledgerSearch('12 345,60'));
  assert.equal(ledgerSearch('САЛФЕТКИ Для стекла'), ledgerSearch('салфетки для стекла'));
});

test('Moscow timestamp includes the correct year across UTC midnight', () => {
  const result = ledgerTime('2026-12-31T21:15:00Z');
  assert.match(result, /2027/);
  assert.match(result, /00:15 МСК/);
});
