'use client';

import { usePathname } from 'next/navigation';
import React, { useCallback, useContext, useEffect, useRef, useState } from 'react';

import { AccessSnapshotBlockedContext } from '@/shared/auth/access-snapshot-boundary';
import { useAuth } from '@/shared/auth/use-auth';
import { recordRecentPath } from '@/shared/ui/global-command/global-command-recent';
import { Drawer } from '@/shared/ui/overlays';

import { AppHeader } from './app-header';
import styles from './app-shell.client.module.css';
import { UnreadRooms, type UnreadRoom } from './unread-rooms';
import { listChatRooms } from '@/entities/chat/api/chat-client';
import { workspaceShell, workspaceFinance, workspaceResources, workspaceHR, workspaceSystem } from '@/shared/config/workspace';
import { useAccessRevision } from '@/shared/auth/use-access-revision';
import { resolveGlobalNavigation } from '../global-command/global-command-registry';
import { workspaceContext } from './workspace-navigation';
import { useWorkspaceLayer } from './use-workspace-layer';
import { AppNavigation, AppSidebar, MobileDock } from './app-sidebar';

const emptyPins: string[] = [];
const SIDEBAR_STORAGE_KEY = 'service-ops.sidebar.expanded';

interface AppShellClientProps {
  children: React.ReactNode;
}

export function AppShellClient({ children }: AppShellClientProps): React.JSX.Element {
  const pathname = usePathname();
  const moduleName = pathname.split('/')[1] ?? '';
  const workspaceModule = (workspaceFinance && moduleName === 'accountability') ||
    (workspaceResources && ['inventory', 'equipment', 'rubber-mats'].includes(moduleName)) ||
    (workspaceHR && moduleName === 'candidates') ||
    (workspaceSystem && ['settings', 'user-absences', 'user-substitutions', 'counterparties'].includes(moduleName));
  const { user } = useAuth();
  const accessBlocked = useContext(AccessSnapshotBlockedContext);
  const contentRef = useRef<HTMLElement>(null);
  const [sidebarExpanded, setSidebarExpanded] = useState(false);
  const accessRevision = useAccessRevision();
  const layers = useWorkspaceLayer(accessRevision, accessBlocked);
  const [legacyOpen, setMobileMenuOpen] = useState(false);
  const mobileMenuOpen = workspaceShell ? layers.layer === 'sections' : legacyOpen;
  const openMenu = () => workspaceShell ? layers.open('sections') : setMobileMenuOpen(true);
  const dismissMenu = () => workspaceShell ? layers.close() : setMobileMenuOpen(false);
  const canAccessChats = user?.capabilities?.canAccessChats ?? false;
  const [chatUnread, setChatUnread] = useState<{ revision: string; count: number; rooms: UnreadRoom[] } | null>(null);
  const chatUnreadCount = chatUnread?.revision === accessRevision ? chatUnread.count : 0;
  useEffect(() => {
    if (!canAccessChats) {
      setChatUnread(null);
      return;
    }

    let active = true;
    const refreshUnreadCount = (): void => {
      void listChatRooms({ view: 'active' })
        .then((rooms) => {
          if (!active) return;
          const unread = rooms.filter(room => room.unreadCount > 0)
            .map(({ id, displayTitle, unreadCount, lastMessageAt }) => ({ id, displayTitle, unreadCount, lastMessageAt }))
            .sort((a, b) => (b.lastMessageAt ?? '').localeCompare(a.lastMessageAt ?? ''));
          setChatUnread({ revision: accessRevision, rooms: unread, count: unread.reduce((sum, room) => sum + room.unreadCount, 0) });
        })
        .catch(() => { if (active) setChatUnread(null); });
    };

    refreshUnreadCount();
    const timer = window.setInterval(refreshUnreadCount, 30_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [accessRevision, canAccessChats, pathname]);


  const pinKey = `clean40.sections:${user?.id}`;
  const [pinned, setPinned] = useState<{ key: string; ids: string[] }>();
  const pins = pinned?.key === pinKey ? pinned.ids : emptyPins;
  useEffect(() => {
    if (!workspaceShell || !user) return;
    try {
      const ids: unknown = JSON.parse(localStorage.getItem(pinKey) ?? '[]');
      if (Array.isArray(ids)) setPinned({ key: pinKey, ids: ids.filter(id => typeof id === 'string') });
    } catch { /* Optional local preference. */ }
  }, [pinKey, user]);
  const togglePin = (id: string) => {
    const ids = pins.includes(id) ? pins.filter(value => value !== id) : [id, ...pins];
    setPinned({ key: pinKey, ids });
    try { localStorage.setItem(pinKey, JSON.stringify(ids)); } catch { /* Session only. */ }
  };

  const links = React.useMemo(() => {
    const visible = resolveGlobalNavigation(user, true).filter(item => item.id !== 'nav-order-calendar')
      .map(item => item.id === 'nav-user-absences' && !workspaceShell ? { ...item, label: 'Календарь' } : item);
    if (workspaceShell) return visible;
    const order = ['dashboard', 'approvals', 'objects', 'counterparties', 'orders', 'accountability', 'inventory',
      'mats', 'equipment', 'tasks', 'timesheet', 'user-absences', 'plan', 'user-substitutions', 'candidates', 'employees', 'settings'];
    return order.flatMap(id => visible.filter(item => item.id === 'nav-' + id));
  }, [user]);
  const navigation = { links, pins, unread: chatUnreadCount };
  // Nested destinations use the same capability checks as their owning screens.
  const dockLinks = React.useMemo(() => {
    const allowed = [...links];
    const caps = user?.capabilities;
    const add = (id: string, label: string, href: string) => {
      allowed.push({ id, label, href, kind: 'navigation', group: 'Навигация' });
    };
    const calendar = resolveGlobalNavigation(user, true).find(item => item.id === 'nav-order-calendar');
    if (calendar) allowed.push(calendar);
    if (caps?.canAccessInventory && caps.canViewInventoryMovements) add('nav-movements', 'Журнал движений', '/inventory/movements');
    if (caps?.canDiscoverAccountabilityReview) add('nav-review', 'Проверка подотчёта', '/accountability/queue');
    if (caps?.canAccessCandidates && caps.canCreateCandidate) add('nav-new-candidate', 'Создать кандидата', '/candidates/new');
    return allowed;
  }, [links, user]);
  const showDock = workspaceShell && !accessBlocked && !['chats', 'files'].includes(moduleName)
    && !/^\/objects\//.test(pathname) && !pathname.endsWith('/new') && !pathname.endsWith('/edit')
    && (pathname === '/settings/notifications' || !!workspaceContext(dockLinks, pathname).root);


  useEffect(() => {
    setMobileMenuOpen(false);
  }, [accessBlocked, pathname]);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const mobile = window.matchMedia('(max-width: 760px)');
    const closeOnDesktop = (): void => {
      if (!mobile.matches) { if (workspaceShell) layers.close(); else setMobileMenuOpen(false); }
    };
    closeOnDesktop();
    mobile.addEventListener('change', closeOnDesktop);
    return () => mobile.removeEventListener('change', closeOnDesktop);
  }, [mobileMenuOpen, layers.close]);

  useEffect(() => {
    try {
      setSidebarExpanded(window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === 'true');
    } catch {
      // Storage can be unavailable in hardened/private browser contexts.
    }
  }, []);

  useEffect(() => {
    recordRecentPath(user?.id, pathname);
  }, [pathname, user?.id]);

  const toggleSidebar = useCallback((): void => {
    setSidebarExpanded((current) => {
      const next = !current;
      try {
        window.localStorage.setItem(SIDEBAR_STORAGE_KEY, String(next));
      } catch {
        // Keep the in-memory preference even when persistence is unavailable.
      }
      return next;
    });
  }, []);

  const dashboardWide = pathname === '/dashboard';

  return (
    <>
      <div className="app-shell" data-workspace={workspaceShell || undefined} data-dock={showDock || undefined} data-sidebar-expanded={sidebarExpanded ? 'true' : 'false'}>
        <a
          className={`ui-button ui-button--primary ${styles.skipLink}`}
          href="#main-content"
          onClick={(event) => {
            if (!contentRef.current) return;
            event.preventDefault();
            contentRef.current.focus();
          }}
        >
          Перейти к содержимому
        </a>
        <AppSidebar {...navigation} expanded={sidebarExpanded} onToggle={toggleSidebar} />

        <div className="app-main">
          <div className={styles.topbarAnchor}>
            <AppHeader mobileMenuOpen={mobileMenuOpen} onOpenMobileMenu={openMenu} navigation={navigation}
              layers={layers} onPin={togglePin} showDock={showDock} />
          </div>
          <main
            id="main-content"
            data-ops={workspaceModule ? moduleName : undefined}
            data-workspace-section={workspaceShell && !['chats','files'].includes(moduleName) ? moduleName : undefined}
            data-module={workspaceModule ? moduleName : undefined}
            data-workspace-content={workspaceShell && !/^\/(chats|files)(\/|$)/.test(pathname) || undefined}
            ref={contentRef}
            tabIndex={-1}
            className={`app-content${dashboardWide ? ` ${styles.dashboardWide}` : ''}`}
          >
            <UnreadRooms.Provider value={canAccessChats && !accessBlocked && chatUnread?.revision === accessRevision ? chatUnread.rooms : null}>
              {children}
            </UnreadRooms.Provider>
          </main>
          {showDock && <MobileDock {...navigation} links={dockLinks} hr={user?.roleCode === 'hr'}
            lead={['founder', 'director', 'deputy_founder', 'deputy_director', 'corporate_director', 'operation_manager'].includes(user?.roleCode ?? '')} open={mobileMenuOpen} onOpen={openMenu} />}
        </div>
      </div>
      <Drawer
        id="mobile-navigation"
        data-workspace={workspaceShell || undefined}
        className={styles.mobileMenu}
        open={mobileMenuOpen}
        onOpenChange={open => { if (!open) dismissMenu(); }}
        title="Разделы CRM"
        onClick={(event) => {
          if (event.target !== event.currentTarget) return;
          const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect();
          if (event.clientX < left || event.clientX >= right || event.clientY < top || event.clientY >= bottom) {
            dismissMenu();
          }
        }}
      >
        {mobileMenuOpen && (
          <AppNavigation {...navigation} links={workspaceShell ? dockLinks : links} onPin={workspaceShell ? togglePin : undefined}
            openSearch={workspaceShell && user && user.capabilities?.canAccessSearch !== false
              ? () => layers.close(() => layers.open('search')) : undefined}
            onNavigate={sameSection => {
            if (!workspaceShell || sameSection) dismissMenu();
            else layers.consume();
          }} />
        )}
      </Drawer>
    </>
  );
}
