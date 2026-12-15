import assert from 'node:assert/strict';

// Use an authenticated manager on an isolated test origin and a readable order
// with attendance, reports, an editable checklist and at least six employees.
export async function verifyWorkspaceOrders(context, origin, orderId, day) {
  const page = await context.newPage();
  const card = origin + '/one-time-orders/' + orderId;
  const path = '/api/v1/one-time-orders/' + orderId;
  const errors = [];
  let denied = false;
  const sensitive = [];
  const fixture = { id: '00000000-0000-4000-8000-000000000044', fullName: 'Учебный профиль' };
  page.setDefaultTimeout(7500);
  page.on('pageerror', e => errors.push(e.message));
  await page.route(origin + '/api/v1/**', async route => {
    const req = route.request();
    const url = new URL(req.url());
    if (!['GET', 'HEAD'].includes(req.method())) {
      if (!['/api/v1/search/recent', '/api/v1/auth/refresh'].includes(url.pathname)) errors.push(req.method() + ' ' + url.pathname);
      return route.fulfill({ json: {} });
    }
    if (denied && url.pathname === path) {
      const res = await route.fetch();
      assert(res.ok());
      const data = await res.json();
      // Narrow only. No new action is granted to the test account.
      for (const key of Object.keys(data.capabilities)) {
        if (!key.startsWith('canRead') || /Reports|Attendance|Timesheet|Finance/.test(key)) data.capabilities[key] = false;
      }
      return route.fulfill({ json: data });
    }
    if (denied && url.pathname.startsWith(path + '/') && /daily-report|attendance|timesheet/.test(url.pathname)) {
      sensitive.push(url.pathname);
      return route.fulfill({ status: 403, json: {} });
    }
    if (url.pathname === '/api/v1/visit-plans' && url.searchParams.get('date') === day) {
      const res = await route.fetch();
      assert(res.ok());
      const data = await res.json();
      return route.fulfill({ json: { ...data, plan: {
        id: fixture.id, manager: fixture, createdBy: fixture, planDate: day, version: 1,
        report: 'Выезды проверены', reportClosedAt: null, reportDueAt: null,
        entries: Array.from({ length: 12 }, (_, i) => ({
          id: String(i), clientName: 'Учебный адрес ' + (i + 1), createdBy: fixture,
          object: null, isUnplanned: i === 11, visitedAt: null, visitReport: null,
        })),
      } } });
    }
    if (url.pathname === '/api/v1/visit-plans/' + fixture.id + '/history') return route.fulfill({ json: [] });
    return route.continue();
  });
  const cleanWidth = async () => assert(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth));
  try {
    for (const width of [390, 768, 1130, 1280, 1600]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await page.goto(card + '?section=execution');
      const tabs = page.getByRole('tablist', { name: 'Разделы разового заказа' });
      await tabs.waitFor();
      assert(await tabs.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      await cleanWidth();
      await page.locator('.work-links a[href="#one-time-order-daily-report"]').click();
      await page.locator('#one-time-order-daily-report textarea').waitFor();
      await page.locator('a[href$="#attendance"]').click();
      const find = page.getByRole('searchbox', { name: 'Поиск для отметки' });
      await find.waitFor();
      const checks = page.locator('#attendance input[type=checkbox]');
      const previous = await page.locator('#attendance input:checked').count();
      const total = await checks.count();
      await find.fill('__no_match__');
      assert.equal(await checks.count(), 0);
      await find.fill('');
      assert.equal(await checks.count(), total);
      assert.equal(await page.locator('#attendance input:checked').count(), previous);
      await cleanWidth();
      await page.goto(origin + '/visit-plans?date=' + day);
      await page.getByText('Учебный адрес 12', { exact: false }).first().waitFor();
      await page.locator('a[href="#visit-report"]').click();
      await page.locator('#visit-report').waitFor();
      await cleanWidth();
      await page.locator('.order-date-link').click();
      await page.waitForURL(url => url.searchParams.get('activeOn') === day && Boolean(url.searchParams.get('managerUserId')));
    }
    denied = true;
    for (const width of [390, 1600]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(card + '?section=execution');
      await page.locator('#one-time-order-specification article').first().waitFor();
      assert.equal(await page.locator('a[href$="#attendance"], #one-time-order-daily-report, a[href="#one-time-order-daily-report"]').count(), 0);
      assert.equal(await page.locator('#one-time-order-specification input[type=checkbox]:enabled').count(), 0);
      await page.getByRole('tab', { name: 'Команда' }).click();
      await page.getByRole('tabpanel', { name: 'Команда' }).waitFor();
      await cleanWidth();
    }
    assert.deepEqual(sensitive, []);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}
