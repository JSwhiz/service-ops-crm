import assert from 'node:assert/strict';
import test from 'node:test';

import { LeadershipDashboardService } from '../src/modules/dashboard/leadership-dashboard.service';

test('leadership separates personal decisions, task signals and staffing before applying preview limits', async (t) => {
  const clock = t.mock.timers;
  clock.enable({ apis: ['Date'], now: new Date('2026-12-08T05:29:00Z') });
  const actor = { id: 'actor', login: 'test', fullName: 'Test User', roleCode: 'founder', isActive: true };
  const task = (id: string, status = 'in_progress', isOverdue = false, assigned = true) => ({
    id, title: id, status, isOverdue, dueAt: '2026-12-08T02:00:00Z', createdAt: '2026-12-01T10:00:00Z',
    assignees: assigned ? [{ id: actor.id, isActive: true }] : [],
  });
  const tasks = [
    ...Array.from({ length: 5 }, (_, i) => task(`late-${i}`, 'in_progress', true)),
    task('confirm', 'awaiting_confirmation'), task('upcoming'), task('other', 'in_progress', false, false),
    task('cancelled', 'cancelled', true),
  ];
  const approval = (id: string, canApprove: boolean, canReject: boolean, canCancel = false) => ({
    id, sourceEntityType: 'object', sourceEntityId: id, createdAt: '2026-12-08T05:00:00Z',
    summary: { title: id, subtitle: null }, capabilities: { canApprove, canReject, canCancel },
  });
  const approvals = [approval('read-only', false, false), approval('cancel-only', false, false, true), approval('approve-only', true, false), approval('both', true, true)];
  const objects = [
    { id: 'first', name: 'First', employees: [{ id: 'shared' }] },
    { id: 'second', name: 'Second', employees: [{ id: 'shared' }, { id: 'other' }] },
  ].map(object => ({ ...object, responsible: { id: actor.id } }));
  const stubs = [
    {
      object: { findMany: async () => objects.map(({ id }) => ({ id })) },
      objectAuditLog: { findMany: async () => [] },
      objectShiftAttendance: { findMany: async () => [{ objectId: 'first' }] },
      objectStaffPosition: { findMany: async () => [] },
    },
    { listObjects: async () => objects }, { listTasks: async () => tasks },
    { getDashboardSummary: async () => ({ items: [], totalAccessible: 0, overdueTotal: 0, startingToday: 0 }) },
    { listRequests: async () => approvals },
    { listAccounts: async () => [] }, { listEmployees: async () => ({ total: 0 }) }, { list: async () => ({ total: 0 }) },
  ] as unknown as ConstructorParameters<typeof LeadershipDashboardService>;
  const service = new LeadershipDashboardService(...stubs);

  const preview = await service.getDashboard(actor);
  assert.equal(preview.attention.items.length, 5);
  assert.equal(preview.attention.pendingApprovals, 4);
  assert.equal(preview.today.decisionsRequired, 2);
  assert.equal(preview.today.employeesOnObjects, 2);
  assert.equal(preview.today.objectsWithoutAttendanceMark, 0);
  assert.equal(preview.tasks.totalRelevant, 1);
  assert.deepEqual(preview.tasks.items.map(item => item.id), ['upcoming']);

  clock.tick(60_000);
  const expanded = await service.getDashboard(actor, true);
  assert.equal(expanded.today.employeesOnObjects, 2);
  assert.equal(expanded.today.objectsWithoutAttendanceMark, 1);
  assert.deepEqual(expanded.attention.items.flatMap(item => item.approval?.id ?? []), ['approve-only', 'both']);
  assert.ok(expanded.attention.items.some(item => item.taskId === 'confirm'));
  assert.deepEqual(expanded.tasks.items.map(item => item.id), ['upcoming']);
});
