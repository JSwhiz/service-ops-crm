import assert from 'node:assert/strict';
import test from 'node:test';

import { loginAndGetCookieHeader } from './helpers/auth';
import { createTestApp } from './helpers/create-test-app';

interface LeadershipDashboardPayload {
  timeZone: string;
  attention: { total: number; items: unknown[] };
  today: {
    activeObjects: number;
    employeesOnObjects: number;
    objectsWithoutAttendanceMark: number;
    oneTimeOrders: number;
    decisionsRequired: number;
  };
  tasks: { totalRelevant: number; items: unknown[] };
  money: { available: boolean };
  objects: { active: number; problematic: number; items: unknown[] };
  orders: { totalAccessible: number; items: unknown[] };
  people: {
    available: boolean;
    userAbsencesAvailable: boolean;
    userAbsencesToday: number | null;
  };
}

test('leadership dashboard is access-safe and returns bounded operational previews', async (t) => {
  const { app, baseUrl } = await createTestApp();
  const [founderCookie, managerCookie] = await Promise.all([
    loginAndGetCookieHeader({
      baseUrl,
      login: 'founder',
      password: 'founder123',
    }),
    loginAndGetCookieHeader({
      baseUrl,
      login: 'manager1',
      password: 'manager123',
    }),
  ]);

  t.after(async () => {
    await app.close();
  });

  const response = await fetch(`${baseUrl}/api/v1/dashboard/leadership`, {
    headers: { Cookie: founderCookie },
  });
  assert.equal(response.status, 200);
  const payload = (await response.json()) as LeadershipDashboardPayload;

  assert.equal(payload.timeZone, 'Europe/Moscow');
  assert.ok(payload.attention.items.length <= 5);
  assert.ok(payload.tasks.items.length <= 5);
  assert.ok(payload.objects.items.length <= 4);
  assert.ok(payload.orders.items.length <= 3);
  assert.ok(payload.today.activeObjects >= 0);
  assert.ok(payload.today.employeesOnObjects >= 0);
  assert.ok(payload.objects.problematic <= payload.objects.active);
  assert.equal(typeof payload.money.available, 'boolean');
  assert.equal(typeof payload.people.available, 'boolean');
  assert.equal(payload.people.userAbsencesAvailable, true);
  assert.equal(typeof payload.people.userAbsencesToday, 'number');

  const expandedResponse = await fetch(
    `${baseUrl}/api/v1/dashboard/leadership?expanded=true&fullQueue=true`,
    { headers: { Cookie: founderCookie } },
  );
  assert.equal(expandedResponse.status, 200);
  const expanded = (await expandedResponse.json()) as LeadershipDashboardPayload;
  assert.equal(expanded.attention.items.length, expanded.attention.total);
  assert.equal(expanded.tasks.items.length, expanded.tasks.totalRelevant);
  assert.equal(expanded.attention.total, payload.attention.total);
  assert.equal(expanded.tasks.totalRelevant, payload.tasks.totalRelevant);
  assert.equal(expanded.people.userAbsencesAvailable, true);

  const assigned = async (date: string) => fetch(
    `${baseUrl}/api/v1/tasks?assignedToMe=true&openDueOn=${date}&page=1&limit=20`,
    { headers: { Cookie: managerCookie } },
  );
  assert.equal((await assigned('2026-02-30')).status, 400);
  const registry = await assigned('2026-12-28');
  assert.equal(registry.status, 200);
  const list = await registry.json() as { items: { dueAt: string; status: string }[] };
  for (const row of list.items) {
    assert.ok(row.dueAt >= '2026-12-27T21:00:00' && row.dueAt < '2026-12-28T21:00:00');
    assert.ok(!['completed', 'cancelled'].includes(row.status));
  }

  const forbidden = await fetch(`${baseUrl}/api/v1/dashboard/leadership`, {
    headers: { Cookie: managerCookie },
  });
  assert.equal(forbidden.status, 403);
});
