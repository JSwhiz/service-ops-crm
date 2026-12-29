/* global document, window */
import assert from 'node:assert/strict';

// Pass an authenticated Playwright context for a manager on the isolated Workspace fixture.
// The context must start with an empty localStorage. No business mutations.
export async function verifyWorkspaceShell(context, origin) {
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.text().includes('useInsertionEffect must not schedule updates')) errors.push(message.text());
  });
  page.setDefaultTimeout(7500);
  const registry = origin + '/objects?sortBy=name&sortDirection=asc';
  const menu = page.locator('#mobile-navigation');
  const search = page.locator('.command-dialog');
  const links = page.locator('aside nav a');
  const paths = locator => locator.evaluateAll(nodes => nodes.map(node => node.pathname));
  const settled = () => page.locator('main [role="tabpanel"] button[aria-haspopup=dialog]:visible').first().waitFor();
  const back = async target => {
    await page.goBack();
    await page.waitForURL(target);
  };
  const clearLayer = async locator => {
    await locator.waitFor({ state: 'hidden' });
    await page.waitForFunction(() => !window.history.state?.workspaceLayer);
    assert.equal(page.url(), registry);
  };
  try {
    for (const width of [390, 768, 1130, 1280, 1600]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : width === 768 ? 1024 : 900 });
      await page.goto(registry);
      await settled();
      const available = await paths(links);
      assert.equal(available.length, new Set(available).size);
      assert(!available.includes('/settings'));
      assert(available.includes('/chats'));
      assert.equal(await page.locator('.workspace-dock').isVisible(), width === 390);
      if (width === 390) {
        const more = page.locator('.workspace-dock button');
        await more.click();
        await menu.waitFor();
        assert.deepEqual(await paths(menu.locator('a')), available);
        await page.goBack();
        await clearLayer(menu);
        await more.click();
        await menu.locator('a[href="/objects"]').click();
        await clearLayer(menu);
        await more.click();
        await menu.locator('a[href="/tasks"]').click();
        await page.waitForURL(origin + '/tasks');
        await back(registry);
        await settled();
        await page.locator('.workspace-dock a[href="/dashboard"]').click();
        await page.waitForURL(origin + '/dashboard');
        await back(registry);
        await settled();
      } else {
        const toggle = page.locator('.app-sidebar__toggle');
        await toggle.click();
        assert.deepEqual(await paths(links), available);
        await page.locator('.workspace-pin').click();
        await page.reload();
        await settled();
        await page.locator('.workspace-pin[aria-pressed=true]').waitFor();
        assert.equal((await paths(links))[0], '/objects');
        await page.locator('.workspace-pin').click();
        await toggle.click();
        assert.deepEqual(await paths(links), available);
      }
      await page.keyboard.press('Meta+k');
      await search.waitFor();
      for (const title of ['Ковры', 'План на день']) {
        await search.getByRole('option', { name: title, exact: true }).waitFor({ state: 'attached' });
      }
      await page.goBack();
      await clearLayer(search);
      await page.keyboard.press('Control+k');
      await search.waitFor();
      await page.keyboard.press('Escape');
      await clearLayer(search);
      await page.locator('.global-command-trigger').click();
      await search.locator('input').fill('Объекты');
      await search.locator('[aria-selected=true]').getByText('Объекты', { exact: true }).waitFor();
      await page.keyboard.press('Enter');
      await clearLayer(search);
      await page.locator('.global-command-trigger').click();
      await search.locator('input').fill('Задачи');
      await search.locator('[aria-selected=true]').getByText('Задачи', { exact: true }).waitFor();
      await page.keyboard.press('Enter');
      await page.waitForURL(origin + '/tasks');
      await back(registry);
      await settled();
      assert.equal(await search.isVisible(), false);
      await page.locator('main a[href^="/objects/"]:visible').first().click();
      await page.waitForURL(url => url.pathname.startsWith('/objects/'));
      await page.locator('.workspace-back').click();
      await page.waitForURL(registry);
      await settled();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), 0);
      await page.locator(width === 390 ? '.workspace-dock a[href="/chats"]' : 'aside nav a[href="/chats"]').click();
      await page.waitForURL(url => url.pathname === '/chats');
      await page.locator('.chat-page-stack').waitFor();
      assert.equal(await page.locator('.workspace-dock').count(), 0);
      console.log('shell OK', width);
    }
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
}
