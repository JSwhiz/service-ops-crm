import assert from 'node:assert/strict';

// Only for a test origin. Requests which could persist a business change never reach the API.
export async function verifyObjectDetail(context, origin, objectId, { editor = false } = {}) {
  const page = await context.newPage();
  const base = origin + '/objects/' + objectId;
  const path = '/api/v1/objects/' + objectId;
  page.setDefaultTimeout(6200);
  const errors = [];
  const writes = [];
  let large = false, denied = false, plan = false, empty = false;
  let positions = 0, reports = 0;
  const day = '2026-12-15';
  const uid = i => '00000000-0000-4000-8000-' + String(i).padStart(12, '0');
  const expand = item => Array.from({ length: 180 }, (_, i) => ({
    ...item, id: uid(i + 1), fullName: 'Сотрудник ' + (i + 1), activeSubstitutions: [],
  }));
  page.on('pageerror', e => errors.push(e.message));
  await page.route(origin + '/api/v1/**', async route => {
    const req = route.request();
    const url = new URL(req.url()).pathname;
    const mock = json => route.fulfill({ json });
    if (url === path + '/scheduling/preview') {
      if (!plan) return route.continue();
      return mock({
        from: day, to: '2026-12-16', recommendedGroups: null, warnings: [],
        coverage: [{ positionId: uid(1), date: day, required: 2, assigned: 1, uncovered: 1, intervals: [] }],
        shifts: expand({}).map((item, i) => ({
          employeeId: item.id, positionId: uid(1), revisionId: uid(1), groupKey: 'g1', timeRangeKey: 'night',
          operationDate: i === 1 ? '2026-12-16' : day, contourId: null,
          startsAt: i === 1 ? '2026-12-16T19:00:00Z' : '2026-12-15T19:00:00Z',
          endsAt: i === 1 ? '2026-12-17T04:00:00Z' : '2026-12-16T04:00:00Z',
        })),
      });
    }
    if (req.method() !== 'GET' && !['/api/v1/objects/creation-capabilities','/api/v1/object-scheduling/preview'].includes(url)) {
      if (url === path + '/attendance' || url === path || url === '/api/v1/objects') writes.push(req.postDataJSON());
      return route.fulfill({ status: 403, json: {} });
    }
    if (url.includes('/daily-report')) reports++;
    if (url === path + '/scheduling/positions') {
      positions++;
      if (denied) {
        const data = await (await route.fetch()).json();
        return mock({ ...data, capabilities: { ...data.capabilities, managePositions: false, confirmAttendance: false } });
      }
    }
    if (denied && url === path) {
      const o = await (await route.fetch()).json();
      return mock({ ...o, capabilities: { ...o.capabilities, canViewReportsHistory: false, canOperateAttendance: false, canEditDailyReport: false, canSubmitDailyReport: false } });
    }
    if (large && url === path + '/employees') {
      const data = await (await route.fetch()).json();
      return mock(empty ? [] : expand(data[0]));
    }
    if (large && url === path + '/attendance/today') {
      const data = await (await route.fetch()).json();
      return mock({ ...data, employees: empty ? [] : expand(data.employees[0]), employeeIds: [], employeeFacts: [], suggestedEmployeeIds: [], attendanceMode: plan ? 'scheduled' : 'manual' });
    }
    return route.continue();
  });
  const button = name => page.getByRole('button', { name, exact: true }).first();
  const viewport = width => page.setViewportSize({ width, height: width === 390 ? 844 : 960 });
  const tab = async section => {
    await page.goto(base + '#' + section);
    await page.locator('#' + section + '[data-active]').waitFor();
  };
  try {
    await viewport(390);
    if (editor) {
      await page.goto(origin + '/objects/new');
      await page.getByRole('region', { name: 'Клин', exact: true }).getByRole('button', { name: 'В форму', exact: true }).click();
      await page.locator('#new-object-name').fill('Рабочая проверка');
      await page.locator('#new-object-address').fill('Тестовый адрес');
      for (const w of [390,768,1130,1280,1600]) {
        await viewport(w);
        assert.equal(await page.locator('nav[aria-label="Разделы создания объекта"]:visible, [data-object-editor] [class*=mobileSections]:visible').count(), 1);
        await button('Договор и контакты →').click();
        await page.locator('form[data-active-section=contract]').waitFor();
        await button('← Назад').click();
        assert.equal(await page.locator('#new-object-name').inputValue(), 'Рабочая проверка');
      }
      await viewport(390);
      await button('Договор и контакты →').click();
      await button('Команда и графики →').click();
      await button('Добавить позицию').click();
      await page.locator('input[placeholder*="уборщ" i]:visible').first().fill('Дежурный');
      await button('Шаблон графика').click();
      await page.getByRole('option', { name: /2\/2 — две группы/ }).first().click();
      const dates = page.locator('input[data-date-picker-input]:visible');
      const tomorrow = new Date(Date.now() + 86400000).toLocaleDateString('ru-RU', { timeZone: 'Europe/Moscow' });
      for (const index of [0, 1]) {
        await dates.nth(index).fill(tomorrow);
        await dates.nth(index).press('Tab');
      }
      const previewDate = page.locator('[data-schedule-preview]:visible input[data-date-picker-input]').first();
      await previewDate.fill('32.12.2026');
      await button('Показать расписание').click();
      await page.waitForTimeout(300);
      assert.equal(await page.locator('.object-plan:visible').count(), 0);
      await button('Создать объект').click();
      await page.waitForTimeout(600);
      assert.equal(writes.length, 1);
      assert.equal(writes[0].name, 'Рабочая проверка');
      assert.equal(writes[0].address, 'Тестовый адрес');
      assert.equal(writes[0].staffingPositions[0].groups.length, 2);
      assert(writes[0].staffingPositions[0].template.anchorDate);
      assert.deepEqual(writes[0].staffingPositions[0].groups.map(group => group.timeRanges.length), [1, 1]);
      assert.equal(await page.locator('#new-object-address').inputValue(), 'Тестовый адрес');
      await page.goto(base + '/edit');
      await page.locator('#edit-main').waitFor();
      await page.getByText('Перейти к разделу').click();
      await page.locator('a[href="#edit-rates"]:visible').click();
      await page.waitForURL(/#edit-rates$/);
      assert.equal(await page.locator('#edit-rates:visible').count(), 1);
      await page.getByText('Перейти к разделу').click();
      await page.locator('a[href="#edit-main"]:visible').click();
      const name = page.locator('#edit-main input').first();
      await name.fill('Контроль редактирования');
      await button('Сохранить карточку').click();
      await page.waitForTimeout(500);
      assert.equal(writes.length, 2);
      assert.equal(writes[1].name, 'Контроль редактирования');
      assert.equal(await name.inputValue(), 'Контроль редактирования');
      assert.deepEqual(errors, []);
      console.log('editor OK');
      return;
    }
    large = true;
    await tab('team');
    const roster = page.locator('#team input[type=search]').first();
    await roster.fill('180');
    await page.locator('#team li').filter({ hasText: 'Сотрудник 180' }).first().waitFor();
    assert.equal(positions, 0);
    assert.equal(await page.locator('a[href$="/edit"]').count(), 0);
    await button('Графики').click();
    await button('Показать расписание').waitFor();
    assert(positions > 0);
    plan = true;
    await button('Показать расписание').click();
    await page.locator('.object-plan-days button').last().click();
    await page.locator('.object-plan').getByText('Сотрудник 2', { exact: true }).waitFor();
    assert.equal(await page.locator('.object-plan-line').count(), 1);
    console.log('team, preview OK');
    plan = false;
    await tab('today');
    const search = page.getByRole('searchbox', { name: 'Поиск для отметки присутствия' });
    await search.fill('180');
    const checkbox = page.locator('#today input[type=checkbox]:visible').first();
    await checkbox.check();
    await page.locator('#today input[type=number]:visible').first().fill('6.5');
    await search.fill('Сотрудник 23');
    await checkbox.check();
    await search.fill('180');
    assert.equal(await page.locator('#today input[type=number]:visible').first().inputValue(), '6.5');
    await button('Сохранить присутствие').click();
    await page.waitForTimeout(400);
    assert.equal(writes.length, 1);
    assert.deepEqual(writes[0].employeeIds.sort(), [uid(23),uid(180)]);
    assert.equal(writes[0].employeeFacts.find(x => x.employeeId === uid(180)).workedHours, 6.5);
    console.log('manual attendance OK');
    await page.reload();
    await button('Назначить подмену').click();
    await button('Сохранить подмену').waitFor();
    await page.getByRole('group', { name: 'Действия на сегодня' }).getByRole('link', { name: 'Отчёт', exact: true }).click();
    await page.getByRole('textbox', { name: 'Что сделано за день' }).fill('Рабочий черновик');
    await page.locator('nav[aria-label="Разделы объекта"] a[href="#team"]:visible').click();
    await page.goBack();
    await page.locator('#today[data-active]').waitFor();
    assert.equal(await page.getByRole('textbox', { name: 'Что сделано за день' }).inputValue(), 'Рабочий черновик');
    console.log('replacement and report return OK');
    plan = true;
    await page.getByRole('group', { name: 'Действия на сегодня' }).getByRole('link', { name: 'Смены', exact: true }).click();
    await page.reload();
    const shiftSearch = page.getByRole('searchbox', { name: 'Поиск по сменам' });
    await shiftSearch.fill('180');
    await page.locator('#object-today-shifts').getByText('Сотрудник 180', { exact: true }).waitFor();
    assert.equal(await button('Сохранить присутствие').count(), 0);
    denied = true;
    reports = 0;
    await page.reload();
    await shiftSearch.waitFor();
    assert.equal(reports, 0);
    assert.equal(await page.locator('a[href="#reports"],#object-today-report').count(), 0);
    assert.equal(await button('Подтвердить выход').count(), 0);
    assert.equal(await button('Окончательно отправить отчёт').count(), 0);
    await tab('team');
    await button('Графики').click();
    await button('Показать расписание').waitFor();
    assert.equal(await button('Добавить позицию').count(), 0);
    denied = false;
    empty = true;
    plan = false;
    await page.reload();
    await page.locator('#team[data-active]').waitFor();
    await page.waitForTimeout(500);
    assert.equal(await page.locator('#team [class*=rosterRow]').count(), 0);
    await page.goto(origin + '/objects/new');
    await page.getByText('У вас нет права создавать объекты.').waitFor();
    assert.equal(await page.locator('#new-object-name').count(), 0);
    assert.deepEqual(errors, []);
    console.log('scheduled attendance, restricted access, empty, create denial OK');
  } finally { await page.close(); }
}
