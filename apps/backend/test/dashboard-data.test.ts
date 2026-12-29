import test from 'node:test';
import assert from 'node:assert/strict';
import { collectDashboardRows, objectCount, taskDay } from '../src/modules/dashboard/dashboard-data';
import { ManagerDashboardService } from '../src/modules/dashboard/manager-dashboard.service';
import { parseTaskDeadline } from '../src/modules/tasks/utils/task-deadline.util';

test('Moscow task dates cross UTC midnight and the year boundary', () => {
  for (const dueTime of ['00:00', '00:30', '02:59', '03:00', '23:59']) {
    const { dueAt } = parseTaskDeadline({ dueTime, dueDate: '2027-01-01', timeZone: 'Europe/Moscow' });
    assert.equal(taskDay(dueAt!.toISOString()), '2027-01-01');
  }
  assert.equal(taskDay('2026-12-31T20:59:59Z'), '2026-12-31');
  assert.equal(taskDay(null), null);
  assert.deepEqual(
    [1, 2, 5, 11, 21].map((x) => objectCount(x)),
    ['1 объект', '2 объекта', '5 объектов', '11 объектов', '21 объект'],
  );
});

test('read every authorized page once, deduplicate identical records and propagate failures', async () => {
  const rows = await collectDashboardRows(async (page) => ({
    items: [{ id: 'common' }, { id: String(page) }],
    totalPages: 3,
  }));
  assert.deepEqual(
    rows.map((x) => x.id),
    ['common', '1', '2', '3'],
  );
  await assert.rejects(
    collectDashboardRows(async (page) => {
      if (page === 2) throw new Error('incomplete');
      return { items: [{ id: 'first' }], totalPages: 2 };
    }),
    /incomplete/,
  );
});

test('manager counts a midnight deadline and a live order beyond the first two pages, all seven signals remain accessible', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-27T21:10:00Z') });
  const actor = { id: 'a', login: 'actor', fullName: 'Actor', roleCode: 'manager', isActive: true };
  const pageOf = (page: number, limit: number, order: boolean) => ({
    totalPages: Math.ceil(250 / limit),
    total: 250,
    items: Array.from({ length: 250 }, (_, i) => ({
      id: String(i),
      title: String(i),
      status: i < (order ? 249 : 241) ? 'completed' : 'in_progress',
      executionStartDate: '2026-12-28',
      assignees: [{ id: actor.id, isActive: true }],
      isOverdue: i < 248,
      dueAt: i === 249 ? '2026-12-28T21:30:00Z' : i === 248 ? '2026-12-27T21:30:00Z' : '2026-12-26T14:00:00Z',
    })).slice((page - 1) * limit, page * limit),
  });
  const empty = { findMany: async () => [] };
  const assignments = { count: async () => 1 };
  const deps = [
    {
      object: empty,
      employee: empty,
      oneTimeOrder: empty,
      objectAssignment: assignments,
      oneTimeOrderAssignment: assignments,
    },
    { listObjects: async () => [] },
    { listTasks: async (_: unknown, q: { page: number; limit: number }) => pageOf(q.page, q.limit, false) },
    { listOrders: async (_: unknown, q: { page: number; limit: number }) => pageOf(q.page, q.limit, true) },
  ] as unknown as ConstructorParameters<typeof ManagerDashboardService>;
  const d = await new ManagerDashboardService(...deps).getDashboard(actor, true);
  assert.equal(d.today.myTasksToday, 1);
  assert.equal(d.today.oneTimeOrders, 1);
  assert.equal(d.attention.total, 7);
  assert.equal(d.attention.items.length, 7);
});
