import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveGlobalActions, resolveGlobalNavigation } from '../global-command/global-command-registry.ts';
import { isResolvableRecent } from '../global-command/global-command-recent.ts';
import { currentDockItem, dockItems, filterNavigation, matchesCommandKey, workspaceContext, workspaceSections } from './workspace-navigation.ts';

test('pinned items cannot resurrect a denied section or add a new route', () => {
  const user = { capabilities: {
    canAccessObjects: false, canAccessChats: false, canCreateObject: false,
    canAccessVisitPlans: false, canAccessMats: false, canManageUserAccess: false,
  } };
  const nav = resolveGlobalNavigation(user, true);
  const denied = ['nav-chats', 'nav-objects', 'nav-plan', 'nav-mats', 'nav-settings', 'unknown'];
  const sections = workspaceSections(nav, [...denied, 'nav-tasks', 'nav-tasks']);
  assert.deepEqual(sections[0].items.map(item => item.id), ['nav-tasks']);
  for (const list of [nav, dockItems(nav), sections.flatMap(group => group.items)]) {
    assert(!list.some(item => denied.includes(item.id)));
  }
  assert(!resolveGlobalActions(user).some(action => action.href === '/objects/new'));
  assert.equal(workspaceContext(nav, '/objects/id').root, undefined);
});

test('same permission source for rail and dock, review-only order access and nested calendar', () => {
  const nav = resolveGlobalNavigation({ capabilities: {
    canAccessChats: true, canViewAllOneTimeOrderReviews: true, canAccessOneTimeOrders: false,
    canManageUserAccess: true, canViewOneTimeOrderCalendar: true,
  } }, true);
  const visible = workspaceSections(nav, ['nav-mats']).flatMap(group => group.items);
  assert.deepEqual(visible.map(item => item.id).sort(), nav.map(item => item.id).sort());
  assert(visible.some(item => item.href === '/settings'));
  assert(visible.some(item => item.href === '/visit-plans'));
  assert.equal(workspaceContext(visible, '/one-time-orders/calendar').root.href, '/one-time-orders');
  assert.equal(workspaceContext(visible, '/objects-old').root, undefined);
  assert.deepEqual(dockItems(nav).map(item => item.href), ['/dashboard', '/objects', '/tasks', '/chats']);
});

test('command key handles both layouts and ignores composition and unrelated shortcuts', () => {
  assert(matchesCommandKey({ metaKey: true, key: 'л' }));
  assert(matchesCommandKey({ ctrlKey: true, code: 'KeyK', key: 'K' }));
  for (const extra of [{ shiftKey: true }, { altKey: true }, { isComposing: true }, { ctrlKey: false }]) {
    assert(!matchesCommandKey({ ctrlKey: true, key: 'k', ...extra }));
  }
});

test('dock keeps muscle memory across sections and uses permitted role priorities', () => {
  const links = ['dashboard', 'objects', 'tasks', 'chats', 'employees', 'timesheet', 'approvals']
    .map(name => ({ id: 'nav-' + name, href: '/' + name }));
  const items = dockItems(links).map(item => item.href);
  assert.deepEqual(dockItems(links, true).map(x => x.href), ['/dashboard', '/tasks', '/approvals', '/chats']);
  const hr = [...links, { id: 'nav-candidates', href: '/candidates' }];
  assert.deepEqual(dockItems(hr, false, true).map(x => x.href), ['/dashboard', '/candidates', '/employees', '/chats']);
  assert.deepEqual(items, ['/dashboard', '/objects', '/tasks', '/chats']);
  assert.equal(new Set(items).size, 4);
});

test('malformed local history cannot suppress valid recent items in the palette', () => {
  const valid = { type: 'object', id: '00000000-0000-4000-8000-000000000001' };
  const rows = [valid, { ...valid, id: '11111111-1111-1111-1111-111111111111' },
    { ...valid, type: 'unknown' }, { ...valid, id: 'invalid' }];
  assert.deepEqual(rows.filter(isResolvableRecent), [valid]);
});


test('context dock highlights the most specific permitted destination only', () => {
  const links = [
    { id: 'nav-dashboard', href: '/dashboard' }, { id: 'nav-orders', href: '/one-time-orders' },
    { id: 'nav-order-calendar', href: '/one-time-orders/calendar' }, { id: 'nav-plan', href: '/visit-plans' },
  ];
  const items = dockItems(links, true);
  assert.deepEqual(items.map(i => i.caption), ['Сегодня', 'Заказы', 'План', 'Календарь']);
  assert.equal(currentDockItem(items, '/one-time-orders/calendar'), 'nav-order-calendar');
  assert.equal(currentDockItem(items, '/one-time-orders/123'), 'nav-orders');
  assert.equal(currentDockItem(items, '/one-time-orders-extra'), undefined);
  const reduced = dockItems(links.slice(0, 2), true);
  assert.deepEqual(reduced.map(i => i.caption), ['Сегодня', 'Заказы']);
});

test('mobile search uses the allowed commands and preserves the exact current page', () => {
  const links = [
    { id: 'nav-plan', label: 'План на день', keywords: 'визиты', href: '/visit-plans' },
    { id: 'nav-review', label: 'Проверка подотчёта', href: '/accountability/queue' },
    { id: 'nav-accountability', label: 'Подотчёт', href: '/accountability' },
  ];
  assert.deepEqual(filterNavigation(links, ' ВИЗИТ '), [links[0]]);
  assert.deepEqual(filterNavigation(links.slice(2), 'проверка'), []);
  assert.equal(currentDockItem(filterNavigation(links, 'подотчет'), '/accountability/queue'), 'nav-review');
  assert.deepEqual(workspaceSections(links, [])[1].items, [links[2], links[1]]);
});

test('a restricted dock never labels an unrelated destination as substitutions', () => {
  const links = [{ id: 'nav-other', label: 'Пример', href: '/example' }];
  assert.equal(dockItems(links)[0].caption, 'Пример');
});
