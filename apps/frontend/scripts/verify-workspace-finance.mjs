import assert from 'node:assert/strict';

// Use an authenticated training account with an active ledger and expense creation.
// The exercise opens dialogs, but never submits a transaction or a review decision.
export async function verifyWorkspaceFinance(context, origin, { canIssue, canReview }) {
  const page = await context.newPage();
  const writes = [];
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/v1/accountability/') &&
        !['GET', 'HEAD'].includes(request.method())) writes.push(request.method());
  });
  const button = name => page.getByRole('button', { name, exact: true }).first();
  try {
    await page.goto(origin + '/accountability');
    await page.locator('[data-money]:visible').first().waitFor();
    await button('Как рассчитывается остаток').click();
    await page.locator('#own-account-totals:visible').waitFor();
    await button('Как рассчитывается остаток').click();

    await button('Добавить расход').click();
    await page.locator('dialog[open]').first().waitFor();
    await page.goBack();
    await page.locator('[data-money]:visible').first().waitFor();
    await page.locator('dialog[open]').waitFor({ state: 'hidden' });
    assert.equal(await button('Выдать').isVisible(), canIssue);
    if (canIssue) {
      await button('Выдать').click();
      const form = page.locator('[data-issue]:visible');
      await form.locator('input[inputmode=decimal]').fill('0');
      const review = page.getByRole('dialog').getByRole('button', { name: 'Проверить' });
      assert(await review.isDisabled());
      await form.locator('input[inputmode=decimal]').fill('125.505');
      assert(await review.isDisabled());
      await form.locator('input[inputmode=decimal]').fill('125,50');
      await review.click();
      const confirmation = page.locator('.ledger-check');
      await confirmation.waitFor();
      assert.match(await confirmation.innerText(), /125,50/);
      await button('Изменить').click();
      assert.equal(await form.locator('input[inputmode=decimal]').inputValue(), '125,50');
      await button('Свернуть выбор счёта').click();
      await page.locator('dialog[open]').waitFor({ state: 'hidden' });
    }

    await page.goto(origin + '/accountability/queue');
    if (canReview) {
      const tabs = page.getByRole('navigation', { name: 'Вид финансовой очереди' });
      for (const name of ['Сверки', 'Поступления по заказам', 'Расходы']) {
        await tabs.getByText(name, { exact: true }).click();
        await tabs.locator('[aria-current]').filter({ hasText: name }).waitFor();
      }
    } else {
      await page.getByText(/нет права просмотра/).waitFor();
      assert.equal(await page.locator('[data-queue-summary]').count(), 0);
    }
    assert.deepEqual(errors, []);
    assert.deepEqual(writes, []);
  } finally {
    await page.close();
  }
}
