'use client';

import Link from 'next/link';
import React from 'react';

import { workspaceShell } from '@/shared/config/workspace';
import { usePathname } from 'next/navigation';
import type { CommandItem } from '../global-command/global-command-registry';
import { currentDockItem, dockItems, filterNavigation, workspaceSections } from './workspace-navigation';
import { NavLink } from '@/shared/ui/nav-link/nav-link';

import styles from './app-shell.client.module.css';

export interface NavigationProps {
  links: CommandItem[];
  pins: string[];
  unread: number;
}

interface AppSidebarProps extends NavigationProps {
  expanded: boolean;
  onToggle: () => void;
}

type IconName =
  | 'chats'
  | 'plan'
  | 'workspace'
  | 'approvals'
  | 'objects'
  | 'counterparties'
  | 'orders'
  | 'accountability'
  | 'inventory'
  | 'mats'
  | 'equipment'
  | 'tasks'
  | 'timesheet'
  | 'calendar'
  | 'substitutions'
  | 'candidates'
  | 'employees'
  | 'settings';

function Icon({ name }: { name: IconName }): React.JSX.Element {
  const common = {
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.7,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  };

  switch (name) {
    case 'chats':
      return <svg viewBox="0 0 24 24" {...common}><path d="M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-8l-5 3v-3H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z"/><path d="M8 11h.01M12 11h.01M16 11h.01"/></svg>;
    case 'plan':
      return <svg viewBox="0 0 24 24" {...common}><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>;
    case 'workspace':
      return <svg viewBox="0 0 24 24" {...common}><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>;
    case 'approvals':
      return <svg viewBox="0 0 24 24" {...common}><path d="M8 4h8"/><path d="M9 3h6a1 1 0 0 1 1 1v2H8V4a1 1 0 0 1 1-1Z"/><rect x="5" y="5" width="14" height="16" rx="2"/><path d="m8.5 13 2.2 2.2 4.8-5"/></svg>;
    case 'objects':
      return <svg viewBox="0 0 24 24" {...common}><path d="M4 20V7l8-4 8 4v13"/><path d="M8 20v-5h8v5M8 9h.01M12 9h.01M16 9h.01M8 12h.01M12 12h.01M16 12h.01"/></svg>;
    case 'counterparties':
      return <svg viewBox="0 0 24 24" {...common}><path d="M4 20V8h10v12M14 11h6v9M7 11h4M7 15h4M17 14h1M17 17h1M8 20v-2h2v2"/></svg>;
    case 'orders':
      return <svg viewBox="0 0 24 24" {...common}><path d="M6 3h12v18H6z"/><path d="M9 7h6M9 11h6M9 15h3"/></svg>;
    case 'accountability':
      return <svg viewBox="0 0 24 24" {...common}><rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18M16 15h2"/><path d="M7 6V4h10v2"/></svg>;
    case 'inventory':
      return <svg viewBox="0 0 24 24" {...common}><path d="m4 7 8-4 8 4-8 4-8-4Z"/><path d="m4 7v10l8 4 8-4V7M12 11v10"/></svg>;
    case 'mats':
      return <svg viewBox="0 0 24 24" {...common}><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 8h10M7 12h10M7 16h4"/><path d="M6 4v16M18 4v16"/></svg>;
    case 'equipment':
      return <svg viewBox="0 0 24 24" {...common}><path d="M14.5 6.5a4 4 0 0 0-5.3 5.3L4 17l3 3 5.2-5.2a4 4 0 0 0 5.3-5.3l-2.6 2.6-3-3 2.6-2.6Z"/></svg>;
    case 'tasks':
      return <svg viewBox="0 0 24 24" {...common}><path d="M9 5h11M9 12h11M9 19h11"/><path d="m3.5 5 1 1 2-2M3.5 12l1 1 2-2M3.5 19l1 1 2-2"/></svg>;
    case 'timesheet':
      return <svg viewBox="0 0 24 24" {...common}><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M8 3v4M16 3v4M3 10h18M8 14h2M14 14h2M8 18h2M14 18h2"/></svg>;
    case 'calendar':
      return <svg viewBox="0 0 24 24" {...common}><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M8 3v4M16 3v4M3 10h18M8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01"/></svg>;
    case 'substitutions':
      return <svg viewBox="0 0 24 24" {...common}><path d="M4 8h15m-4-4 4 4-4 4M20 16H5m4-4-4 4 4 4"/></svg>;
    case 'candidates':
      return <svg viewBox="0 0 24 24" {...common}><circle cx="9" cy="8" r="3"/><path d="M3.5 20a5.5 5.5 0 0 1 11 0M17 8v6M14 11h6"/></svg>;
    case 'employees':
      return <svg viewBox="0 0 24 24" {...common}><circle cx="8" cy="8" r="3"/><circle cx="17" cy="9" r="2.5"/><path d="M2.5 20a5.5 5.5 0 0 1 11 0M13 20a4.5 4.5 0 0 1 9 0"/></svg>;
    case 'settings':
      return <svg viewBox="0 0 24 24" {...common}><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06-2.86 2.86-.06-.06A1.7 1.7 0 0 0 15 19.4a1.7 1.7 0 0 0-1 .6 1.7 1.7 0 0 0-.4 1.1V21H9.6v-.1A1.7 1.7 0 0 0 8.5 19.4a1.7 1.7 0 0 0-1.88.34l-.06.06-2.86-2.86.06-.06A1.7 1.7 0 0 0 4.1 15a1.7 1.7 0 0 0-.6-1 1.7 1.7 0 0 0-1.1-.4H2.3V9.6h.1A1.7 1.7 0 0 0 4.1 8.5a1.7 1.7 0 0 0-.34-1.88l-.06-.06L6.56 3.7l.06.06A1.7 1.7 0 0 0 8.5 4.1a1.7 1.7 0 0 0 1-.6 1.7 1.7 0 0 0 .4-1.1v-.1h4v.1A1.7 1.7 0 0 0 15 4.1a1.7 1.7 0 0 0 1.88-.34l.06-.06 2.86 2.86-.06.06A1.7 1.7 0 0 0 19.4 8.5a1.7 1.7 0 0 0 .6 1 1.7 1.7 0 0 0 1.1.4h.1v4h-.1A1.7 1.7 0 0 0 19.4 15Z"/></svg>;
  }
}

function ToggleIcon({ expanded }: { expanded: boolean }): React.JSX.Element {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={expanded ? 'm14.5 7-5 5 5 5' : 'm9.5 7 5 5-5 5'} />
    </svg>
  );
}

const icons: Record<string, IconName> = {
  'nav-dashboard': 'workspace',
  'nav-approvals': 'approvals',
  'nav-objects': 'objects',
  'nav-counterparties': 'counterparties',
  'nav-orders': 'orders',
  'nav-order-calendar': 'calendar',
  'nav-movements': 'substitutions',
  'nav-review': 'approvals',
  'nav-new-candidate': 'candidates',
  'nav-accountability': 'accountability',
  'nav-inventory': 'inventory',
  'nav-mats': 'mats',
  'nav-equipment': 'equipment',
  'nav-tasks': 'tasks',
  'nav-timesheet': 'timesheet',
  'nav-user-absences': 'calendar',
  'nav-plan': workspaceShell ? 'plan' : 'tasks',
  'nav-user-substitutions': 'substitutions',
  'nav-candidates': 'candidates',
  'nav-employees': 'employees',
  'nav-settings': 'settings',
  'nav-chats': 'chats',
};

export function NavigationIcon({ item, unread }: { item: CommandItem; unread: number }) {
  return <>
    <Icon name={icons[item.id] ?? 'workspace'} />
    {item.id === 'nav-chats' && unread > 0 && <span className="workspace-count">{unread > 99 ? '99+' : unread}</span>}
  </>;
}

function accessibleLabel(item: CommandItem, unread: number) {
  return item.id === 'nav-chats' && unread > 0 ? `Чаты, непрочитанных: ${unread}` : item.label;
}

export function AppNavigation({ links, pins, unread, onNavigate, onPin, openSearch }: NavigationProps & {
  onPin?: (id: string) => void;
  openSearch?: () => void;
  onNavigate?: (sameSection: boolean) => void }) {
  const panel = React.useRef<HTMLElement>(null);
  const pathname = usePathname();
  React.useEffect(() => {
    if (!workspaceShell) return;
    const nav = panel.current;
    const active = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!active || !nav) return;
    const row = active.getBoundingClientRect();
    const region = nav.getBoundingClientRect();
    if (row.top < region.top || row.bottom > region.bottom) active.scrollIntoView({ block: 'nearest' });
  }, [pathname, pins]);

  const [favorites, showFavorites] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const term = query.trim();
  const results = filterNavigation(links, term);
  const current = workspaceShell ? currentDockItem(links, pathname) : undefined;
  const sections = workspaceShell ? workspaceSections(favorites ? results.filter(item => pins.includes(item.id)) : results, onPin && !favorites ? [] : pins) : [];

  const render = (item: CommandItem) => (
    <NavLink key={item.id} active={workspaceShell ? current === item.id : undefined} href={item.href} label={item.label} accessibleName={accessibleLabel(item, unread)}
      icon={<NavigationIcon item={item} unread={unread} />} onNavigate={onNavigate}
      replace={workspaceShell && Boolean(onNavigate)} showTooltip={!onNavigate} />
  );

  return (
    <nav ref={panel} className={onNavigate ? styles.mobileNavigation : 'app-sidebar__nav'} aria-label={onNavigate ? 'Основная навигация' : undefined}>
      {workspaceShell && onNavigate && (
        <div className="workspace-find">
          <input type="search" autoComplete="off" placeholder="Найти раздел" aria-label="Найти раздел"
            value={query} onChange={event => setQuery(event.target.value)} />
          <div className="ops-scopes">
            <button type="button" aria-pressed={!favorites} onClick={() => showFavorites(false)}>Разделы</button>
            <button type="button" aria-pressed={favorites} onClick={() => showFavorites(true)}>Избранное</button>
            {openSearch && <button type="button" onClick={openSearch}>Недавние</button>}
          </div>
          {!sections.length && <p role="status">{favorites && !term ? 'Нет закреплённых разделов' : 'Разделов не найдено'}</p>}
        </div>
      )}
      {workspaceShell ? sections.map(group => (
        <div className="workspace-group" key={group.label} role="group" aria-label={group.label}>
          <div className="workspace-group-label" aria-hidden="true">{group.label}</div>
          {group.items.map(item => onPin ? <div key={item.id} className="workspace-destination">
            {render(item)}
            <button type="button" aria-label={(pins.includes(item.id) ? 'Открепить ' : 'Закрепить ') + item.label}
              aria-pressed={pins.includes(item.id)} onClick={() => onPin(item.id)}>
              <svg width="18" height="18" viewBox="0 0 20 20" fill={pins.includes(item.id) ? 'currentColor' : 'none'} stroke="currentColor"
                strokeWidth="1.5" strokeLinejoin="round" aria-hidden="true">
                <path d="m10 1.8 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8L1.5 8l5.9-.9Z" />
              </svg>
            </button>
          </div> : render(item))}

        </div>
      )) : <>
        <div className="app-sidebar__nav-main">{links.filter(item => item.id !== 'nav-settings').map(render)}</div>
        <div className="app-sidebar__nav-bottom">{links.filter(item => item.id === 'nav-settings').map(render)}</div>
      </>}
    </nav>
  );
}

export function MobileDock({ links, unread, open, onOpen, lead, hr }: NavigationProps & { hr: boolean; lead: boolean; open: boolean; onOpen: () => void }) {
  const pathname = usePathname();
  const items = dockItems(links, lead, hr);
  const active = currentDockItem(items, pathname);
  return (
    <nav className="workspace-dock" aria-label="Быстрые разделы">
      {items.map(item => (
        <Link key={item.id} href={item.href} aria-label={item.id === 'nav-chats' ? accessibleLabel(item, unread) : item.caption}
          aria-current={active === item.id ? 'page' : undefined}>
          <span aria-hidden="true"><NavigationIcon item={item} unread={unread} /></span>
          {item.caption}
        </Link>
      ))}
      <button type="button" aria-controls="mobile-navigation" aria-expanded={open} aria-haspopup="dialog"
        data-current={!active} onClick={onOpen}>
        <span aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="currentColor">
            {[5, 12, 19].map(x => <circle key={x} cx={x} cy="12" r="1.8" />)}
          </svg>
        </span>Ещё
      </button>
    </nav>
  );
}

export function AppSidebar({ expanded, onToggle, ...navigation }: AppSidebarProps): React.JSX.Element {
  const pathname = usePathname();
  const core = ['nav-dashboard', 'nav-chats', 'nav-tasks', 'nav-approvals', 'nav-objects', 'nav-orders', 'nav-employees', 'nav-timesheet', 'nav-accountability'];
  const compact = navigation.links.filter(item => core.includes(item.id) || navigation.pins.includes(item.id)
    || pathname === item.href || pathname.startsWith(item.href + '/'));
  const home = navigation.links.find(item => item.href === '/dashboard');
  const mark = <span className="workspace-logo">{expanded ? 'Clean' : 'C'}<span>40</span></span>;
  return (
    <aside className="app-sidebar" aria-label="Основная навигация">
      <div className="app-sidebar__brand-row">
        {workspaceShell ? (home
          ? <Link className="workspace-home" aria-label="Clean40 — рабочий стол" href={home.href}>{mark}</Link>
          : mark) : <Link className="app-sidebar__brand" href="/dashboard" aria-label="Рабочий стол">
          <span className="app-sidebar__brand-mark" aria-hidden="true">SO</span>
          <span className="app-sidebar__brand-copy">
            <span className="app-sidebar__brand-name">Service Ops</span>
            <span className="app-sidebar__brand-subtitle">Workspace</span>
          </span>
        </Link>}
        <button
          type="button"
          className="app-sidebar__toggle"
          onClick={onToggle}
          title={expanded ? 'Свернуть боковую панель' : 'Развернуть боковую панель'}
          aria-label={expanded ? 'Свернуть боковую панель' : 'Развернуть боковую панель'}
          aria-pressed={expanded}
        >
          {workspaceShell ? <>
            <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
              <rect x="2" y="3" width="16" height="14" rx="2" /><path d="M7 3v14" />
              <path d={expanded ? 'm14 7-3 3 3 3' : 'm11 7 3 3-3 3'} />
            </svg>
            {expanded && 'Свернуть'}
          </> : <ToggleIcon expanded={expanded} />}
        </button>
      </div>

      <AppNavigation {...navigation} links={workspaceShell && !expanded ? compact : navigation.links} />
    </aside>
  );
}
