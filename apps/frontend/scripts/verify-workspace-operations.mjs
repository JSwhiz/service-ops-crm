/* global document, window */
import assert from 'node:assert/strict';

// Browser fixtures for an isolated manager context. Never forward a test write.
export async function verifyWorkspaceOperations(context, origin, { baseline = false, capture = async () => {} } = {}) {
  const page = await context.newPage();
  const viewport = width => page.setViewportSize({ width, height: width === 390 ? 844 : width === 768 ? 1024 : 900 });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(7500);
  const api = origin + '/api/v1';
  const user = await (await context.request.get(api + '/auth/me')).json();
  assert(user.roleCodes?.includes('manager') || user.roleCode === 'manager');
  const id = '00000000-0000-4000-8000-000000000042';
  const now = '2026-12-15T12:15:00.000Z';
  const person = { id, login: 'example', fullName: 'Координатор смены', isActive: true };
  const task = {
    id, title: 'Проверить входную группу', createdAt: now, updatedAt: now,
    description: 'Проверить уборку и приложить фото.', priority: 'urgent_important',
    status: 'in_progress', requiresConfirmation: true, isOverdue: true, dueAt: now, dueTimeSpecified: true,
    object: { name: 'БЦ «Северный»', id }, objectId: id, targetName: 'БЦ «Северный»', targetType: 'object',
    createdBy: person, assignees: [{ ...person, id: user.id, fullName: 'Менеджер объекта' }, person],
    completionProgress: { total: 2, completed: 0 }, visibilityType: 'private', completionRequirement: 'none',
    capabilities: { canManageAssignees: true, allowedStatusTransitions: [] }, visibleUsers: [], myAssignment: { assigneeId: user.id, isCompleted: false, currentCompletion: null },
  };
  const queue = [
    { id, kind: 'task', taskId: id, badge: 'Просрочено', tone: 'danger', title: task.title, subtitle: task.targetName, meta: 'до 15:15' },
    ...['Восточный корпус', 'БЦ «Северный»', 'Торговый комплекс «Западный», центральный вход'].map((title, i) => ({
      id: 'notice-' + i, entityId: id, kind: 'scope_issue', issueCode: i ? 'object_daily_report_missing' : 'order_attendance_missing',
      badge: i ? 'Нет отчёта' : 'Без отметки', tone: 'warning', title, subtitle: i ? 'Объект' : 'Разовый заказ', meta: 'Сегодня',
    })),
  ];
  const pending = {
    id, createdBy: person, createdAt: now, updatedAt: now, approvalType: 'task_result_confirmation',
    sourceEntityType: 'task', sourceEntityId: id, status: 'pending', payloadSnapshot: {},
    summary: { title: 'Результат уборки офиса', subtitle: 'Восточный корпус' },
    capabilities: { canApprove: false, canReject: false, canCancel: false },
  };
  const notices = [
    { id, type: 'task', title: 'Срок задачи истёк', body: task.title, targetUrl: '/tasks/' + id, readAt: null, createdAt: now },
    { id: 'read', type: 'task', title: 'Исполнитель назначен', body: 'Восточный корпус', targetUrl: '/tasks', readAt: now, createdAt: now },
  ];
  const list = items => ({ items, page: 1, total: items.length, limit: 20, totalPages: 1 });
  let mode = 'hybrid', removed = 0, gone = false, denied = false, reads = 0;
  let role = 'manager';
  const seen = new Set();
  await page.route(api + '/**', async route => {
    const req = route.request();
    const path = new URL(req.url()).pathname.slice('/api/v1'.length);
    const send = json => route.fulfill({ json });
    if (req.method() !== 'GET') {
      if (path === '/tasks/' + id + '/assignees/' + user.id && req.method() === 'DELETE') {
        removed++;
        return send({ outcome: 'saved_without_access' });
      }
      if (path === '/notifications/' + id + '/read') {
        reads++;
        return send({ ...notices[0], readAt: now });
      }
      return route.fulfill({ status: 403, json: {} });
    }
    if (path === '/auth/me') {
      const caps = { ...user.capabilities };
      if (role === 'sys_admin') {
        for (const key of Object.keys(caps)) if (typeof caps[key] === 'boolean') caps[key] = false;
        caps.canAccessDashboard = true;
      }
      if (role === 'blocked') caps.canAccessDashboard = false;
      return send({ ...user, roleCode: role === 'blocked' ? 'manager' : role, roleCodes: [role === 'blocked' ? 'manager' : role], capabilities: caps });
    }
    if (role === 'sys_admin') {
      seen.add(path);
      if (['/approvals','/tasks','/objects','/one-time-orders','/employees'].includes(path))
        return route.fulfill({ status: 403, json: {} });
    }
    if (path === '/dashboard/manager') {
      if (mode === 'failed') return route.fulfill({ status: 500, json: {} });
      const jobs = ['one_time', 'hybrid'].includes(mode);
      const sites = ['regular', 'hybrid'].includes(mode);
      const issues = queue.filter(x => x.kind === 'task' || (x.issueCode.startsWith('order') ? jobs : sites));
      return send({
        generatedAt: now, scope: { mode, regularAssignments: +sites, oneTimeAssignments: +jobs },
        today: { regularObjects: +sites, oneTimeOrders: +jobs, regularAttendanceMissing: +sites,
          oneTimeAttendanceMissing: +jobs, myTasksToday: 1, employeesOnRegularObjects: sites ? 12 : 0 },
        attention: { total: issues.length, items: issues },
        objects: { total: +sites, items: sites ? [{ id, name: task.targetName, address: 'Центральная площадь, 1', employeeCount: 12, issues: ['object_daily_report_missing'] }] : [] },
        orders: { total: +jobs, items: jobs ? [{ id, title: 'Генеральная уборка', executionAddress: 'Восточный корпус', executionStartDate: now, issues: ['order_attendance_missing'] }] : [] },
        tasks: { totalRelevant: 1, items: mode === 'empty' ? [] : [task] },
      });
    }
    if (path === '/tasks') return send(list([task, { ...task, id: 'long', title: 'Сверить акт и фотографии по итогам работ в технических помещениях торгового комплекса', isOverdue: false, dueAt: null, status: 'awaiting_confirmation' }]));
    if (path === '/tasks/' + id) return denied ? route.fulfill({ status: 403, json: {} }) : send(task);
    if (path.startsWith('/files/entity/')) return send([]);
    if (path === '/approvals') return send(list(gone ? [] : [pending, { ...pending, id: 'decision', summary: { title: 'Проверка результата смены', subtitle: task.targetName }, capabilities: { canApprove: true, canReject: true, canCancel: false } }]));
    if (path === '/notifications') return send(list(notices));
    if (path === '/notifications/unread-count') return send({ count: 1 });

    await route.continue();
  });
  const load = async path => {
    await page.goto(origin + path);
    await page.locator('main').waitFor();
  };
  const button = name => page.getByRole('button', { name, exact: true }).first();
  const dialog = page.locator('dialog[open]:visible').first();
  const close = async () => { await page.keyboard.press('Escape'); await dialog.waitFor({ state: 'hidden' }); };
  const snapshot = async (scene, w) => {
    if (!baseline) assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), 0);
    await capture(page, scene, w);
  };
  try {
    for (const w of [390, 768, 1130, 1280, 1600]) {
      await viewport(w);
      mode = 'hybrid';
      await load('/dashboard');
      await page.getByText(task.title, { exact: true }).first().waitFor();
      await snapshot('hybrid', w);
      if (!baseline) {
        assert.equal(await page.getByText(task.title, { exact: true }).count(), 1);
        if (w === 390) {
          await button('Ещё 1').click();
          await page.getByText(queue[3].title).waitFor();
          await button('Свернуть').click();
        }
        await page.locator('main button').filter({ hasText: /\dбез отметки/i }).first().click();
        await dialog.waitFor();
        assert.equal(await dialog.locator('a[href*="withoutAttendanceOn=2026-12-15"]').count(), 1);
        assert.equal(await dialog.locator('a[href*="issue=attendance_missing"]').count(), 1);
        await close();
      }
      await page.locator('.notification-bell__trigger').click();
      await page.locator('.notification-item').first().waitFor();
      await snapshot('inbox', w);
      await page.keyboard.press('Escape');
      await load('/tasks');
      await page.locator('.task-table__title').first().waitFor();
      await snapshot('list', w);
      {
        if (!baseline) {
          await button('Фильтр').click();
          const menu = page.locator('main [role=menu]');
          await menu.waitFor();
          const box = await menu.boundingBox();
          assert(box && box.x >= 0 && box.x + box.width <= w);
          await page.keyboard.press('Escape');
          await button('Мне').click();
        }
        if (!baseline) await page.waitForURL(/mode=assigned/);
        await page.locator('main a[href^="/tasks/new"]').click();
        await dialog.waitFor();
        await snapshot('create', w);
        await page.goBack();
        await page.waitForURL(url=>url.pathname==='/tasks');
      }
      await load('/approvals?sourceEntityType=task&sourceEntityId=' + id);
      await page.getByText(pending.summary.title, { exact: true }).waitFor();
      await snapshot('decisions', w);
      await page.getByText(pending.summary.title, { exact: true }).click();
      await dialog.waitFor();
      assert.equal(await dialog.getByRole('button', { name: /Подтвердить|Отклонить|Отменить запрос/ }).count(), 0);
      await close();
      await page.getByText('Проверка результата смены', { exact: true }).click();
      await dialog.getByText('Отклонить').waitFor();
      await snapshot('detail', w);
      await close();
      console.log('operations', w);
    }
    if (!baseline) {
      await viewport(390);
      await button('Ожидают решения').click();
      await page.waitForURL(/status=pending/);
      await button('Сбросить').click();
      await page.waitForURL(url => !url.searchParams.has('status') && url.searchParams.get('sourceEntityId') === id);
      await page.getByText('Проверка результата смены', { exact: true }).click();
      await dialog.waitFor();
      gone = true;
      await page.getByText(/Согласование больше недоступно/).waitFor({ timeout: 11000 });
      assert.equal(await dialog.count(), 0);
      for (mode of ['regular', 'one_time', 'empty', 'failed']) {
        await load('/dashboard');
        if (mode === 'failed') {
          await button('Повторить загрузку').waitFor();
          assert.equal(await page.locator('main [data-ops=dashboard]').count(), 0);
        } else {
          await page.getByText(task.title, { exact: true }).waitFor();
          if (mode === 'empty') {
            await page.getByText(task.title, { exact: true }).first().click();
            await dialog.locator('a[href="/tasks/' + id + '"]').waitFor();
            await close();
          }
          if (mode === 'one_time') {
            assert.equal(await page.locator('a[href*="activeOn=2026-12-15"]').count(), 1);
            await page.locator('main button').filter({ hasText: /\dбез отметки/i }).first().click();
            await dialog.waitFor();
            assert.equal(await dialog.locator('a[href*="withoutAttendanceOn=2026-12-15"]').count(), 1);
            assert.equal(await dialog.locator('a[href*="/objects"]').count(), 0);
            await close();
          }
        }
      }
      mode = 'regular';
      await button('Повторить загрузку').click();
      await page.getByText(task.title, { exact: true }).waitFor();
      denied = true;
      await page.locator('.notification-bell__trigger').click();
      await page.locator('.notification-item').first().click();
      await page.locator('.notification-popover [role=alert]').waitFor();
      assert.equal(reads, 0);
      denied = false;
      await page.locator('.notification-item').first().click();
      await page.waitForURL(origin + '/tasks/' + id);
      assert.equal(reads, 1);
      await page.locator('#task-title').waitFor();
      await button('Удалить').click();
      await dialog.getByText('Удалить', { exact: true }).click();
      await page.getByText('Карточка задачи больше недоступна.').waitFor();
      assert.equal(removed, 1);
      assert.equal(await page.locator('#task-title').count(), 0);
    }
    gone = false;
    for (role of ['senior_manager', 'sys_admin']) {
      mode = 'hybrid';
      await load('/dashboard');
      await page.waitForTimeout(600);
      for (const w of [390, 768, 1130, 1280, 1600]) {
        await viewport(w);
        await snapshot(role, w);
      }
      if (!baseline && role === 'sys_admin') {
        await page.getByText('Нет доступных сводок').waitFor();
        assert.equal(await page.getByText(/срочных вопросов нет/i).count(), 0);
        assert(![...seen].some(path => /^\/(tasks|employees|approvals|objects|one-time-orders)$/.test(path)));
        assert.equal(await page.locator('nav a[href="/tasks"], nav a[href="/approvals"], .notification-bell__trigger').count(), 0);
      }
      if (!baseline && role === 'senior_manager') {
        await load('/tasks');
        await page.locator('.task-table__title').first().waitFor();
        await load('/approvals');
        await page.getByText(pending.summary.title, { exact: true }).waitFor();
        await page.locator('.notification-bell__trigger').click();
        await page.locator('.notification-item').first().waitFor();
        await page.keyboard.press('Escape');
        await load('/settings/notifications');
        await page.locator('[data-ops=device]').waitFor();
      }
      console.log('simulated',role);
    }
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
}
