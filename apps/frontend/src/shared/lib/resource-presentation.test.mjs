import assert from 'node:assert/strict';
import test from 'node:test';
import { inventoryPeriod, inventoryPostingLabel, inventoryEvidenceLabel } from './inventory-presentation.ts';
import { equipmentBaseLocation } from './equipment-presentation.ts';

test('movement filters include the last millisecond of the Moscow business day', () => {
  const { dateFrom, dateTo } = inventoryPeriod('2027-01-01', '2027-01-01');
  assert.equal(new Date(dateFrom).toISOString(), '2026-12-31T21:00:00.000Z');
  assert.equal(new Date(dateTo).toISOString(), '2027-01-01T20:59:59.999Z');
  assert.deepEqual(inventoryPeriod('', ''), {});
  assert.equal('dateFrom' in inventoryPeriod('', '2027-01-02'), false);
  assert.equal('dateTo' in inventoryPeriod('2027-01-02', ''), false);
});

test('missing evidence is independent from an already posted stock change', () => {
  const projection = { hasEvidence: false, approvalBridgeResolvedAt: null, requiresApprovalBridge: true };
  assert.equal(inventoryPostingLabel('applied'), 'Учтено');
  assert.equal(inventoryEvidenceLabel({status: 'applied', projection}), 'Без фото');
  assert.equal(inventoryEvidenceLabel({status: 'applied', projection: {...projection, approvalBridgeResolvedAt: '2026-12-29'}}), 'Подтверждено без фото');
  assert.equal(inventoryEvidenceLabel({status: 'cancelled', projection}), '');
  assert.equal(inventoryEvidenceLabel({status: 'rejected', projection}), '');
  assert.equal(inventoryPostingLabel('pending_approval'), 'Ждёт решения');
  for (const status of ['rejected','cancelled','unknown']) assert.notEqual(inventoryPostingLabel(status), 'Учтено');
});

test('missing assignment does not imply equipment is in storage', () => {
  assert.equal(equipmentBaseLocation('in_storage'), 'Склад');
  for (const status of ['under_repair','written_off','lost','broken','assigned_to_object','assigned_to_one_time_order']) {
    assert.notEqual(equipmentBaseLocation(status), 'Склад');
  }
});
