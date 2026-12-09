import assert from 'node:assert/strict';
import test from 'node:test';

import { ObjectOperationsService } from '../src/modules/object-operations/object-operations.service';
import { ObjectRegistrySignalsService } from '../src/modules/objects/object-registry-signals.service';
import type { AccessRule } from '../src/modules/users-access/types/access-policy.type';

const manager = {
  id: 'manager', login: 'manager', fullName: 'Manager', roleCode: 'manager',
  roleCodes: ['manager'], permissionCodes: [], isActive: true,
};

function fixture(submittedRevision = 0, revision = 1) {
  const objects = ['assigned', 'foreign'].map(id => ({
    id, status: 'active', createdByUserId: 'owner',
    assignments: [{ userId: id === 'assigned' ? manager.id : 'other', assignmentRoleCode: 'manager', isActive: true }],
  }));
  const reportQueries: string[][] = [];
  const empty = { findMany: async () => [] };
  const db = {
    object: { findMany: async () => objects, findFirst: async () => objects[0] },
    objectDailyReport: {
      findMany: async ({ where }: { where: { objectId: { in: string[] } } }) => {
        reportQueries.push(where.objectId.in);
        return where.objectId.in.map(objectId => ({ objectId, submittedRevision, revision }));
      },
      findFirst: async () => { throw new Error('Forbidden report reached storage'); },
    },
    objectAuditLog: empty, objectShiftAttendance: empty, objectStaffPosition: empty,
  };
  return {
    registry: new ObjectRegistrySignalsService(db as never), reportQueries,
    operations: new ObjectOperationsService(db as never, {} as never, {} as never, {} as never,
      {} as never, {} as never, {} as never, {} as never, {} as never, {} as never),
  };
}

test('registry omits denied reports before querying storage, as does the report endpoint', async () => {
  const { registry, reportQueries, operations } = fixture(1);
  const deny: AccessRule = { actionCode: 'objects.reports.read', effect: 'deny', scope: 'selected', selectedIds: ['assigned'] };
  const subject = { ...manager, accessRules: [deny] };
  await assert.rejects(operations.getTodayDailyReport(subject, 'assigned'), { status: 403 });
  const result = await registry.list(subject, ['assigned', 'foreign']);
  assert.deepEqual(result, [{ objectId: 'assigned', attendanceRequired: true, attendanceSubmitted: false }]);
  assert.deepEqual(reportQueries, []);
});

test('registry respects scope and distinguishes unpublished drafts from submitted revisions', async () => {
  for (const [submitted, revision, state] of [[0, 1, 'draft'], [1, 1, 'submitted'], [1, 2, 'draft_after_submission']] as const) {
    const { registry, reportQueries } = fixture(submitted, revision);
    const signals = await registry.list(manager, ['assigned', 'foreign']);
    assert.deepEqual(reportQueries, [['assigned']]);
    assert.equal(signals.length, 1);
    assert.equal(signals[0]?.dailyReportSubmitted, submitted > 0);
    assert.equal(signals[0]?.dailyReportState, state);
  }
});

test('denying attendance edits preserves readable attendance and denying reads omits it', async () => {
  const { registry } = fixture();
  const deny: AccessRule = { actionCode: 'objects.attendance.edit', effect: 'deny', scope: 'selected', selectedIds: ['assigned'] };
  const [readOnly] = await registry.list({ ...manager, accessRules: [deny] }, ['assigned']);
  assert.equal(readOnly?.attendanceRequired, true);
  const [hidden] = await registry.list({ ...manager, accessRules: [{ ...deny, actionCode: 'objects.attendance.read' }] }, ['assigned']);
  assert.equal(Object.hasOwn(hidden ?? {}, 'attendanceRequired'), false);
});
