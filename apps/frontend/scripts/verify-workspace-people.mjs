import assert from 'node:assert/strict';

// Authenticated test manager, manual object with available staff and a nonempty
// current timesheet. Only model large read responses, never submit the forms.
export async function verifyWorkspacePeople(context, origin, objectId) {
  const page = await context.newPage();
  const api = '/api/v1/objects/' + objectId;
  const errors = [];
  const count = 180;
  const staff = Array.from({ length: count }, (_, i) => ({
    id: '00000000-0000-4000-8000-' + String(i + 1).padStart(12, '0'),
    fullName: 'Сотрудник ' + (i + 1),
  }));
  let scheduled = false;
  page.setDefaultTimeout(9000);
  page.on('pageerror', error => errors.push(error.message));
  await page.route(origin + '/api/v1/**', async route => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (path === api + '/scheduling/preview' && scheduled) {
      const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow' }).format(new Date());
      const shifts = staff.map((person, i) => ({
        employeeId: i === 1 ? staff[0].id : person.id, positionId: person.id, revisionId: person.id,
        groupKey: 'group', timeRangeKey: 'shift' + i, contourId: null, operationDate: day,
        startsAt: day + (i === 1 ? 'T10:00:00Z' : 'T05:00:00Z'),
        endsAt: day + (i === 1 ? 'T18:00:00Z' : 'T13:00:00Z'),
      }));
      const { from, to } = req.postDataJSON();
      assert(from < day && to > day, 'Night shifts require neighbouring days');
      shifts.push({ ...shifts[2], operationDate: from, timeRangeKey: 'night',
        startsAt: from + 'T20:00:00Z', endsAt: day + 'T06:00:00Z' });
      return route.fulfill({ json: { from, to, warnings: [], coverage: [], shifts } });
    }
    if (req.method() !== 'GET' || ![api + '/employees', api + '/attendance/today', '/api/v1/timesheets/overview'].includes(path)) {
      return route.continue();
    }
    const response = await route.fetch();
    if (!response.ok()) return route.fulfill({ response });
    const data = await response.json();
    if (path.endsWith('/overview')) {
      const rows = staff.map(person => ({ ...data.rows[0], employeeId: person.id, employeeName: person.fullName }));
      return route.fulfill({ json: { ...data, rows } });
    }
    const people = staff.map(person => ({ ...(data.employees ?? data)[0], ...person, activeSubstitutions: [] }));
    return route.fulfill({ json: Array.isArray(data) ? people : {
      ...data, employees: people, employeeIds: [], employeeFacts: [], submittedAt: null, suggestedEmployeeIds: scheduled ? [] : staff.slice(0, 3).map(person => person.id),
      attendanceMode: scheduled ? 'scheduled' : 'manual',
    } });
  });
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    const today = origin + '/objects/' + objectId + '#today';
    await page.goto(today);
    const group = page.locator('[data-people=presence]');
    const search = group.getByLabel('Поиск для отметки присутствия');
    const selected = group.locator('input[type=checkbox]:checked');
    const proposal = group.getByRole('button', { name: /Выбрать состав/ });
    await proposal.waitFor();
    assert.equal(await selected.count(), 0);
    await group.getByText('Нет выходов', { exact: true }).click();
    await page.getByText('Сегодня никто не вышел?', { exact: true }).waitFor();
    await page.keyboard.press('Escape');
    await proposal.click();
    assert.equal(await selected.count(), 3);
    await page.reload();
    await proposal.waitFor();
    assert.equal(await selected.count(), 0);
    await search.fill('Сотрудник 180');
    await group.locator('input[type=checkbox]:visible').check();
    const hours = group.locator('input[type=number]:visible').first();
    await hours.fill('6.5');
    await search.fill('Сотрудник 101');
    await group.getByText('Выбраны 1', { exact: true }).click();
    assert.equal(await hours.inputValue(), '6.5');
    assert.equal(await group.locator('input[type=checkbox]:visible:checked').count(), 1);
    scheduled = true;
    await page.reload();
    await page.getByText('Пересечения 3', { exact: true }).click();
    assert.equal(await page.locator('.people-overlap').count(), 3);
    await page.getByText('Все 180', { exact: true }).first().click();
    await page.getByLabel('Поиск по сменам').fill('180');
    await page.getByText('Сотрудник 180', { exact: true }).first().waitFor();
    await page.goto(origin + '/timesheet');
    const grid = page.locator('[data-people-grid]');
    const rows = grid.locator('tbody tr:has(.is-employee)');
    await rows.first().waitFor();
    await page.locator('.sheet-week').waitFor();
    assert.equal(await rows.count(), 24);
    assert.equal(await grid.locator('[data-timesheet-cell]').count(), 24);
    await grid.locator('tbody .sheet-object').first().waitFor();
    assert(await grid.evaluate(table => {
      const total = table.querySelector('thead .is-total');
      return Math.abs(total.getBoundingClientRect().right - table.getBoundingClientRect().right) <= 1;
    }), 'The last visible column must end at the edge of the grid');
    await page.locator('.people-sheet-more button').click();
    assert.equal(await rows.count(), 48);
    assert.equal(await grid.locator('[data-timesheet-cell]').count(), 48);
    const current = page.locator('thead [data-today]');
    await current.waitFor();
    assert(await current.evaluate(el => {
      const rect = el.getBoundingClientRect();
      return rect.left >= el.closest('tr').querySelector('.is-employee').getBoundingClientRect().right - 1 &&
        rect.right <= el.closest('[role=region]').getBoundingClientRect().right + 1;
    }));
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}
