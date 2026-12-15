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

export function dockItems(links: CommandItem[], path = '') {
  const captions: Record<string, string> = {
    'nav-dashboard': 'Сегодня', 'nav-objects': 'Объекты', 'nav-tasks': 'Задачи',
    'nav-chats': 'Чаты', 'nav-orders': 'Заказы', 'nav-plan': 'План',
    'nav-employees': 'Люди', 'nav-approvals': 'Решения', 'nav-timesheet': 'Табель',
  };
  const current = workspaceContext(links, path).root?.id;
  const priority = current && ['nav-employees', 'nav-timesheet', 'nav-user-absences', 'nav-user-substitutions'].includes(current)
    ? ['nav-employees', 'nav-timesheet', 'nav-user-absences', 'nav-user-substitutions']
    : current && ['nav-tasks', 'nav-approvals'].includes(current)
      ? ['nav-dashboard', 'nav-tasks', 'nav-approvals', 'nav-chats']
      : current && ['nav-orders', 'nav-plan'].includes(current)
        ? ['nav-dashboard', 'nav-orders', 'nav-plan', 'nav-chats'] : [];
  return [...new Set([...priority, ...Object.keys(captions)])].flatMap(id => {
    const caption = captions[id] ?? (id === 'nav-user-absences' ? 'Календарь' : 'Замещения');
    const item = links.find(entry => entry.id === id);
    return item ? [{ ...item, caption }] : [];
  }).slice(0, 4);
}

export function matchesCommandKey(event: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey' | 'isComposing'>) {
  return (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && !event.isComposing
    && (event.code === 'KeyK' || ['k', 'л'].includes(event.key.toLowerCase()));
}
