import type { CommandItem } from '../global-command/global-command-registry';

// Permission checks live in resolveGlobalNavigation. This table only orders visible links.
const groups = [
  ['Работа', ['nav-dashboard', 'nav-chats', 'nav-tasks', 'nav-approvals']],
  ['Операции', ['nav-objects', 'nav-orders', 'nav-order-calendar', 'nav-plan', 'nav-counterparties']],
  ['Команда', ['nav-employees', 'nav-timesheet', 'nav-user-absences', 'nav-user-substitutions', 'nav-candidates', 'nav-new-candidate']],
  ['Ресурсы', ['nav-accountability', 'nav-review', 'nav-inventory', 'nav-movements', 'nav-equipment', 'nav-mats']],
  ['Система', ['nav-settings']],
] as const;

function normalizeTerm(value: string) {
  return value.trim().toLocaleLowerCase('ru').replaceAll('ё', 'е');
}

export function filterNavigation(links: CommandItem[], query: string) {
  const term = normalizeTerm(query);
  return term ? links.filter(item => normalizeTerm(item.label + ' ' + (item.keywords ?? '')).includes(term)) : links;
}

export function workspaceSections(links: CommandItem[], pins: string[]) {
  const available = new Map(links.map(item => [item.id, item]));
  const take = (ids: readonly string[]) => ids.flatMap(id => {
    const item = available.get(id);
    if (!item) return [];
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

export function dockItems(links: CommandItem[], lead = false, hr = false) {
  const captions: Record<string, string> = {
    'nav-user-absences': 'Календарь', 'nav-user-substitutions': 'Замещения', 'nav-counterparties': 'Контрагенты',
    'nav-inventory': 'Склад', 'nav-movements': 'Журнал', 'nav-equipment': 'Техника', 'nav-mats': 'Ковры',
    'nav-accountability': 'Подотчёт', 'nav-review': 'Проверка', 'nav-candidates': 'Кандидаты',
    'nav-order-calendar': 'Календарь', 'nav-new-candidate': 'Создать', 'nav-settings': 'Доступ',
    'nav-dashboard': 'Сегодня', 'nav-objects': 'Объекты', 'nav-tasks': 'Задачи',
    'nav-chats': 'Чаты', 'nav-orders': 'Заказы', 'nav-plan': 'План',
    'nav-employees': 'Люди', 'nav-approvals': 'Решения', 'nav-timesheet': 'Табель',
  };
  const priority = hr ? ['nav-dashboard', 'nav-candidates', 'nav-employees', 'nav-chats']
    : lead ? ['nav-dashboard', 'nav-tasks', 'nav-approvals', 'nav-chats'] : [];
  const fallback = ['nav-dashboard', 'nav-objects', 'nav-tasks', 'nav-chats', 'nav-orders', 'nav-plan',
    'nav-employees', 'nav-approvals', 'nav-timesheet', ...links.map(item => item.id)];
  return [...new Set([...priority, ...fallback])].flatMap(id => {
    const item = links.find(entry => entry.id === id);
    return item ? [{ ...item, caption: captions[id] ?? item.label }] : [];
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
