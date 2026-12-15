import type { CommandItem } from '../global-command/global-command-registry';

// Permission checks live in resolveGlobalNavigation. This table only orders visible links.
const groups = [
  ['Работа', ['nav-dashboard', 'nav-chats', 'nav-tasks', 'nav-approvals']],
  ['Операции', ['nav-objects', 'nav-orders', 'nav-plan', 'nav-counterparties']],
  ['Команда', ['nav-employees', 'nav-timesheet', 'nav-user-absences', 'nav-user-substitutions', 'nav-candidates']],
  ['Ресурсы', ['nav-accountability', 'nav-inventory', 'nav-equipment', 'nav-mats']],
  ['Система', ['nav-settings']],
] as const;

export function workspaceSections(links: CommandItem[], pins: string[]) {
  const available = new Map(links.map(item => [item.id, item]));
  const take = (ids: readonly string[]) => ids.flatMap(id => {
    const item = available.get(id);
    if (!item || id === 'nav-order-calendar') return [];
    available.delete(id);
    return [item];
  });
  const sections = [
    { label: 'Избранное', items: take(pins) },
    ...groups.map(([label, ids]) => ({ label, items: take(ids) })),
  ];
  const other = take([...available.keys()]);
  if (other.length) sections.push({ label: 'Другое', items: other });
  return sections.filter(section => section.items.length > 0);
}

export function workspaceContext(links: CommandItem[], path: string) {
  const root = links.find(item => path === item.href || path.startsWith(item.href + '/'));
  const group = groups.find(([, ids]) => ids.some(id => id === root?.id))?.[0];
  return { root, group };
}

export function dockItems(links: CommandItem[], path = '', lead = false) {
  const captions: Record<string, string> = {
    'nav-inventory': 'Склад', 'nav-movements': 'Журнал', 'nav-equipment': 'Техника', 'nav-mats': 'Ковры',
    'nav-accountability': 'Подотчёт', 'nav-review': 'Проверка', 'nav-candidates': 'Кандидаты',
    'nav-order-calendar': 'Календарь', 'nav-new-candidate': 'Создать', 'nav-settings': 'Доступ',
    'nav-dashboard': 'Сегодня', 'nav-objects': 'Объекты', 'nav-tasks': 'Задачи',
    'nav-chats': 'Чаты', 'nav-orders': 'Заказы', 'nav-plan': 'План',
    'nav-employees': 'Люди', 'nav-approvals': 'Решения', 'nav-timesheet': 'Табель',
  };
  const current = workspaceContext(links, path).root?.id;
  const contextual: Record<string, string[]> = {
    inventory: ['nav-inventory', 'nav-movements', 'nav-equipment', 'nav-mats'],
    accountability: ['nav-accountability', 'nav-review', 'nav-approvals', 'nav-dashboard'],
    candidates: ['nav-candidates', 'nav-new-candidate', 'nav-employees', 'nav-dashboard'],
    orders: ['nav-orders', 'nav-order-calendar', 'nav-plan', 'nav-dashboard'],
  };
  const moduleName = path.split('/')[1] ?? '';
  const key = ['equipment', 'rubber-mats'].includes(moduleName) ? 'inventory'
    : ['one-time-orders', 'visit-plans'].includes(moduleName) ? 'orders' : moduleName;
  const priority = Object.hasOwn(contextual, key) ? contextual[key]! : current && ['nav-employees', 'nav-timesheet', 'nav-user-absences', 'nav-user-substitutions'].includes(current)
    ? ['nav-employees', 'nav-timesheet', 'nav-user-absences', 'nav-user-substitutions']
    : current && ['nav-tasks', 'nav-approvals'].includes(current)
      ? ['nav-dashboard', 'nav-tasks', 'nav-approvals', 'nav-chats']
      : lead && !!current ? ['nav-dashboard', 'nav-tasks', 'nav-approvals', 'nav-chats'] : [];
  const fallback = ['nav-dashboard', 'nav-objects', 'nav-tasks', 'nav-chats', 'nav-orders', 'nav-plan',
    'nav-employees', 'nav-approvals', 'nav-timesheet'];
  return [...new Set([...priority, ...fallback])].flatMap(id => {
    const caption = captions[id] ?? (id === 'nav-user-absences' ? 'Календарь' : 'Замещения');
    const item = links.find(entry => entry.id === id);
    return item ? [{ ...item, caption }] : [];
  }).slice(0, 4);
}

export function matchesCommandKey(event: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey' | 'isComposing'>) {
  return (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && !event.isComposing
    && (event.code === 'KeyK' || ['k', 'л'].includes(event.key.toLowerCase()));
}


export function currentDockItem(items: { id: string; href: string }[], pathname: string) {
  return items.filter(item => item.href === pathname || pathname.startsWith(item.href + '/'))
    .sort((a, b) => b.href.length - a.href.length)[0]?.id;
}
