import assert from 'node:assert/strict';
import test from 'node:test';

import { ForbiddenException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

import { LeadershipDashboardService } from '../src/modules/dashboard/leadership-dashboard.service';
import { OneTimeOrderAttentionService } from '../src/modules/one-time-orders/one-time-order-attention.service';
import type { PrismaService } from '../src/modules/prisma/prisma.service';
import type { AccessRule } from '../src/modules/users-access/types/access-policy.type';

const actor = { id: 'actor', login: 'test', fullName: 'Test User', roleCode: 'founder', isActive: true };
const now = new Date('2026-12-08T10:00:00.000Z');
const open = { status: { notIn: ['completed', 'cancelled'] } };
const overdue = { deadlineAt: { lt: now } };
const orderBy = [
  { deadlineAt: { sort: 'asc', nulls: 'last' } },
  { executionStartDate: { sort: 'asc', nulls: 'last' } },
  { createdAt: 'asc' }, { id: 'asc' },
];

function order(id: string, deadline: string | null, start = '2026-12-07') {
  return {
    id, title: id, status: 'in_progress', executionAddress: '', linkedObject: null,
    deadlineAt: deadline ? new Date(deadline) : null,
    executionStartDate: new Date(`${start}T00:00:00.000Z`),
    executionEndDate: null, assignments: [],
  };
}

test('the overdue dashboard signal counts the full scope and the same filter as the paginated list', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now });
  const overdueOrder = order('past', '2026-12-08T09:59:59.999Z', '2026-12-08');
  const dueNow = order('due-now', now.toISOString());
  const withoutDeadline = order('no-deadline', null);
  const scopes: Prisma.OneTimeOrderWhereInput[] = [];
  const countScopes: Prisma.OneTimeOrderWhereInput[] = [];
  const prisma = {
    $transaction: (queries: Promise<unknown>[]) => Promise.all(queries),
    oneTimeOrder: {
      findMany: async (args: Prisma.OneTimeOrderFindManyArgs) => {
        scopes.push(args.where ?? {});
        assert.deepEqual(args.orderBy, orderBy);
        if (args.take === 3) {
          assert.equal(args.skip, undefined);
          return [overdueOrder, dueNow, withoutDeadline];
        }
        assert.equal(args.take, 20);
        assert.equal(args.skip, 20);
        return [overdueOrder];
      },
      count: async ({ where }: Prisma.OneTimeOrderCountArgs) => {
        countScopes.push(where ?? {});
        const conditions = Array.isArray(where?.AND) ? where.AND : [];
        if (conditions.some(condition => condition.deadlineAt !== undefined)) return 23;
        if (conditions.some(condition => condition.executionStartDate !== undefined)) return 1;
        return 124;
      },
    },
  };
  const orderAttention = new OneTimeOrderAttentionService(prisma as unknown as PrismaService);
  const stubs = [
    prisma,
    { listObjects: async () => [] },
    { listTasks: async () => [] },
    orderAttention,
    { listRequests: async () => [] },
    { listAccounts: async () => [] },
    { listEmployees: async () => ({ total: 0 }) },
    { list: async () => ({ total: 0 }) },
  ] as unknown as ConstructorParameters<typeof LeadershipDashboardService>;

  const service = new LeadershipDashboardService(...stubs);
  const response = await service.getDashboard(actor);
  const filtered = await orderAttention.list(actor, { overdue: true, page: 2 });

  assert.equal(response.generatedAt, now.toISOString());
  assert.equal(response.orders.totalAccessible, 124);
  assert.equal(response.today.oneTimeOrders, 1);
  assert.deepEqual(response.orders.items.map(({ id, isOverdue }) => ({ id, isOverdue })), [
    { id: 'past', isOverdue: true },
    { id: 'due-now', isOverdue: false },
    { id: 'no-deadline', isOverdue: false },
  ]);
  assert.equal(response.attention.total, 1);
  assert.equal(response.attention.items[0]?.kind, 'overdue_orders');
  assert.equal(response.attention.items[0]?.meta, '23 заказа');
  assert.equal(filtered.items[0]?.deadlineAt, overdueOrder.deadlineAt?.toISOString());
  assert.equal(filtered.items[0]?.isOverdue, true);
  assert.equal(filtered.total, 23);
  assert.equal(filtered.totalPages, 2);
  assert.deepEqual(scopes[0], { AND: [{ AND: [] }, open] });
  assert.deepEqual(scopes[1], { AND: [{ AND: [] }, open, overdue] });
  assert.deepEqual(countScopes[1], scopes[1]);
  assert.deepEqual(countScopes[3], scopes[1]);
});

test('both order views apply the same order visibility and reject a module deny before querying', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now });
  const calls: Prisma.OneTimeOrderWhereInput[] = [];
  const prisma = {
    $transaction: (queries: Promise<unknown>[]) => Promise.all(queries),
    oneTimeOrder: {
      findMany: async ({ where }: Prisma.OneTimeOrderFindManyArgs) => {
        calls.push(where ?? {});
        return [];
      },
      count: async ({ where }: Prisma.OneTimeOrderCountArgs) => {
        calls.push(where ?? {});
        return 0;
      },
    },
  };
  const service = new OneTimeOrderAttentionService(prisma as unknown as PrismaService);
  const manager = { ...actor, roleCode: 'manager' };
  await service.getDashboardSummary(manager, now, '2026-12-08');
  await service.list(manager, { overdue: true });
  const userRules: AccessRule[] = [
    { actionCode: 'one_time_orders.access', effect: 'deny', scope: 'all', selectedIds: [] },
  ];
  const denied = { ...manager, accessRules: userRules };
  await assert.rejects(() => service.getDashboardSummary(denied, now, '2026-12-08'), ForbiddenException);
  await assert.rejects(() => service.list(denied, { overdue: true }), ForbiddenException);
  assert.equal(calls.length, 6);
  assert.deepEqual(calls[2], calls[4]);
  assert.deepEqual(calls[2], calls[5]);
  const where = calls[2]?.AND;
  assert.ok(Array.isArray(where));
  assert.deepEqual(where[0], {
    AND: [{
      OR: [
        { createdByUserId: actor.id },
        { assignments: { some: { userId: actor.id, assignmentRoleCode: 'one_time_manager', isActive: true } } },
      ],
    }],
  });
});
