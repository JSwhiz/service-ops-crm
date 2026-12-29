/* global document */
// Run against the local, read-only Workspace pilot with a seeded manager profile.
// The caller supplies an authenticated, isolated Playwright context, never a password.
import assert from 'node:assert/strict';

export async function verifyWorkspaceObjects(context, origin) {
  const local = new URL(origin);
  assert(['127.0.0.1', 'localhost'].includes(local.hostname), 'Local pilot only');
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(7500);
  const registry = page.locator('main .object-registry[data-pilot]');
  const preview = registry.locator('[role="tabpanel"] button[aria-haspopup="dialog"]:visible').first();
  const panel = page.locator('dialog[open]');
  const report = '**/objects/*/daily-report/today';
  const route = new URL('/objects', local).href;
  try {
    for (const width of [390, 768, 1130, 1280, 1600]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : width === 768 ? 1024 : 900 });
      await page.goto(route);
      await preview.waitFor();
      assert.equal(await registry.locator('a[href="/objects/new"]').count(), 0);
      assert.equal(await registry.locator('a[href^="/objects/"]:visible').count() > 0, true);
      assert.equal(await registry.evaluate(root => [document.documentElement, root,
        ...root.querySelectorAll('[role="region"], [role="list"]')].every(node =>
        node.scrollWidth <= node.clientWidth + 1)), true, 'Horizontal overflow at ' + width);

      if (width === 390) {
        const filters = registry.getByRole('button', { name: /^Фильтры,/ });
        await filters.click();
        await panel.getByRole('radio', { name: 'Активный' }).check();
        await page.goBack();
        await panel.waitFor({ state: 'hidden' });
        assert.equal(page.url(), route);
        await filters.click();
        await panel.getByRole('radio', { name: 'Активный' }).check();
        await panel.getByRole('button', { name: 'Применить' }).click();
      } else {
        await registry.getByRole('button', { name: 'Фильтр', exact: true }).click();
        await page.getByRole('menuitem', { name: 'Активный', exact: true }).click();
      }
      await page.waitForURL(url => url.searchParams.get('status') === 'active');
      await preview.waitFor();
      await registry.getByRole('button', { name: 'Сбросить' }).click();
      await page.waitForURL(route);
      await preview.focus();
      await page.keyboard.press('Enter');
      await panel.getByRole('link', { name: /Дневной отчёт/ }).waitFor();
      assert.equal(await panel.locator('li a').count(), 4);
      await page.goBack();
      await panel.waitFor({ state: 'hidden' });
      assert(await preview.evaluate(button => button === document.activeElement));

      await page.route(report, r => r.fulfill({ status: 403, json: { statusCode: 403 } }), { times: 1 });
      await preview.click();
      await panel.getByText('Недоступно', { exact: true }).waitFor();
      assert.equal(await panel.locator('a[href*="report"]').count(), 0);
      await page.keyboard.press('Escape');
      await panel.waitFor({ state: 'hidden' });
      assert(await preview.evaluate(button => button === document.activeElement));
    }
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}
