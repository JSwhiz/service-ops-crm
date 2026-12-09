import assert from "node:assert/strict";
import test from "node:test";

import type { Prisma } from "@prisma/client";

import { OneTimeOrdersService } from "../src/modules/one-time-orders/one-time-orders.service";

const day = "2026-12-08";
const date = new Date(`${day}T00:00:00Z`);
const actor = {
  id: "manager", login: "manager", fullName: "Manager", roleCode: "manager", isActive: true,
};

function serviceWithPrisma(prisma: object) {
  const stubs = [prisma] as unknown as ConstructorParameters<typeof OneTimeOrdersService>;
  return new OneTimeOrdersService(...stubs);
}

test("today's orders apply assignment, open status and the full execution range before pagination", async () => {
  let listArgs: Prisma.OneTimeOrderFindManyArgs | undefined;
  let countedWhere: Prisma.OneTimeOrderWhereInput | undefined;
  const service = serviceWithPrisma({
    $transaction: (queries: Promise<unknown>[]) => Promise.all(queries),
    oneTimeOrder: {
      findMany: async (args: Prisma.OneTimeOrderFindManyArgs) => {
        listArgs = args;
        return [];
      },
      count: async ({ where }: Prisma.OneTimeOrderCountArgs) => {
        countedWhere = where;
        return 2;
      },
    },
  });
  const result = await service.listOrders(actor, { managerUserId: actor.id, activeOn: day, page: 2, limit: 1 });
  assert.equal(result.total, 2);
  assert.equal(listArgs?.skip, 1);
  assert.equal(listArgs?.take, 1);
  assert.deepEqual(listArgs?.where, countedWhere);
  const conditions = countedWhere?.AND;
  assert.ok(Array.isArray(conditions));
  assert.deepEqual(conditions[1], {
    assignments: { some: { userId: actor.id, assignmentRoleCode: "one_time_manager", isActive: true, user: { isActive: true, deletedAt: null } } },
  });
  assert.deepEqual(conditions[2], {
    status: { notIn: ["completed", "cancelled"] },
    executionStartDate: { lte: date },
    OR: [
      { executionEndDate: { gte: date } },
      { executionEndDate: null, executionStartDate: date },
    ],
  });
});

test("missing attendance uses the current work cycle on the selected day and respects attendance read access", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-08T05:30:00Z") });
  const eligible = [{ id: "marked", workCycle: 1 }, { id: "reopened", workCycle: 2 }, { id: "unmarked", workCycle: 1 }];
  const findCalls: Prisma.OneTimeOrderFindManyArgs[] = [];
  let queriedValues: unknown[] = [];
  let attendanceQueries = 0;
  const deniedVisibility = { AND: [{ id: { in: [] }, OR: [] }] };
  const counted: Prisma.OneTimeOrderWhereInput[] = [];
  const tx = {
    oneTimeOrder: {
      findMany: async (args: Prisma.OneTimeOrderFindManyArgs) => {
        findCalls.push(args);
        if (!args.select) return [];
        const conditions = Array.isArray(args.where?.AND) ? args.where.AND : [];
        return JSON.stringify(conditions[1]) === JSON.stringify(deniedVisibility) ? [] : eligible;
      },
      count: async ({ where }: Prisma.OneTimeOrderCountArgs) => {
        counted.push(where ?? {});
        return 2;
      },
    },
    $queryRaw: async (sql: Prisma.Sql) => {
      attendanceQueries += 1;
      queriedValues = sql.values;
      return [{ oneTimeOrderId: "marked", workCycle: 1 }, { oneTimeOrderId: "reopened", workCycle: 1 }];
    },
  };
  const service = serviceWithPrisma({ $transaction: (run: (client: typeof tx) => Promise<unknown>) => run(tx) });
  await service.listOrders(actor, { managerUserId: actor.id, withoutAttendanceOn: day, page: 2, limit: 1 });
  assert.deepEqual(queriedValues, ["marked", "reopened", "unmarked", day]);
  assert.equal(findCalls[1]?.skip, 1);
  assert.deepEqual(counted[0], findCalls[1]?.where);
  const where = counted[0]?.AND;
  assert.ok(Array.isArray(where));
  assert.deepEqual(where[1], { id: { in: ["reopened", "unmarked"] } });

  await service.listOrders({
    ...actor,
    accessRules: [{ actionCode: "one_time_orders.attendance.read", effect: "deny", scope: "all", selectedIds: [] }],
  } as typeof actor, { managerUserId: actor.id, withoutAttendanceOn: day });
  const visibility = findCalls[2]?.where?.AND;
  assert.ok(Array.isArray(visibility));
  assert.deepEqual(visibility[1], deniedVisibility);
  assert.equal(attendanceQueries, 1);
  const deniedResult = counted[1]?.AND;
  assert.ok(Array.isArray(deniedResult));
  assert.deepEqual(deniedResult[1], { id: { in: [] } });
});

test("orders are not missing attendance before 08:30 Moscow time", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-08T05:29:59Z") });
  const findCalls: Prisma.OneTimeOrderFindManyArgs[] = [];
  const tx = {
    oneTimeOrder: {
      findMany: async (args: Prisma.OneTimeOrderFindManyArgs) => { findCalls.push(args); return []; },
      count: async () => 0,
    },
  };
  const service = serviceWithPrisma({ $transaction: (run: (client: typeof tx) => Promise<unknown>) => run(tx) });
  const result = await service.listOrders(actor, { withoutAttendanceOn: day });
  assert.equal(result.total, 0);
  assert.equal(findCalls.length, 1);
  const conditions = findCalls[0]?.where?.AND;
  assert.ok(Array.isArray(conditions));
  assert.deepEqual(conditions[1], { id: { in: [] } });
});
