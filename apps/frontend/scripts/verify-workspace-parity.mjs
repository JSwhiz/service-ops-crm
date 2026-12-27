import assert from 'node:assert/strict';

export const widths = [390, 768, 1130, 1280, 1600];

// Use two authenticated, read-only Playwright contexts on identical training data.
// Compare observable access boundaries, not labels, row counts or the order of fields.
export async function inspectWorkspacePage(page) {
  return page.evaluate(() => {
    const { document, location, innerWidth } = globalThis;
    const root = document.querySelector('dialog[open]') ?? document.querySelector('main');
    if (!root?.innerText.trim()) throw new Error('Empty page or pending navigation');
    const paths = selector => Array.from(document.querySelectorAll(selector), link => {
      return new URL(link.href).pathname;
    }).sort();
    const controls = Array.from(root.querySelectorAll('input, textarea, select'))
      .filter(field => field.type !== 'hidden' && field.type !== 'search')
      .map(field => [field.name, field.type, field.required, field.disabled].join('|')).sort();
    return {
      path: location.pathname,
      sidebar: paths('.app-sidebar__nav a'),
      bottom: paths('.workspace-dock a'),
      controls,
      denied: /нет (доступа|права)|доступ ограничен|недостаточно прав|доступ запрещён|отказано в доступе/i.test(root.innerText),
      overflow: Math.max(document.documentElement.scrollWidth - innerWidth, 0),
    };
  });
}

// Call after both screens have completed their own data loading.
export async function assertWorkspaceParity(before, after) {
  const [baseline, candidate] = await Promise.all([before, after].map(inspectWorkspacePage));
  assert.equal(candidate.overflow, 0);
  assert.deepEqual(candidate, baseline);
}

// A seeded item that allows movement creation must retain the same draft on collapse.
export async function checkMovementDisclosure(page) {
  const form = page.locator('#stock-movement');
  const show = page.getByRole('button', { name: 'Движение', exact: true });
  const hide = page.getByRole('button', { name: 'Свернуть движение', exact: true });
  await show.click();
  const comment = form.locator('textarea').first();
  await comment.fill('Учебный черновик');
  await hide.click();
  assert.equal(await form.isVisible(), false);
  await show.click();
  assert.equal(await comment.inputValue(), 'Учебный черновик');
  await form.getByRole('button', { name: 'Создать движение' }).waitFor();
  await hide.click();
}
