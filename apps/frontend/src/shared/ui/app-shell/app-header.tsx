'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import React, { useCallback, useContext, useEffect, useRef, useState } from 'react';

import { NotificationBell, readBrowserNotificationsPreference } from '@/features/notification-bell/ui/notification-bell';
import { AccessSnapshotBlockedContext } from '@/shared/auth/access-snapshot-boundary';
import { useAuth } from '@/shared/auth/use-auth';
import { useAccessRevision } from '@/shared/auth/use-access-revision';
import { useOpenAccessRefresh } from '@/shared/auth/use-open-access-refresh';
import { getUserDisplayName, getUserRoleLabel } from '@/shared/lib/display-name';
import { IconButton } from '@/shared/ui/foundation';
import {
  GlobalCommandPalette,
  GlobalCommandTrigger,
  GlobalCreateMenu,
} from '@/shared/ui/global-command/global-command';
import { UserAvatar } from '@/shared/ui/user-avatar/user-avatar';
import { AvatarPhotoDialog } from '@/shared/ui/user-avatar/avatar-photo-dialog';
import { avatarPhotoUrl } from '@/shared/ui/user-avatar/avatar-photo';
import { CheckIcon, ChevronDownIcon, ChevronLeftIcon } from '@/shared/ui/icons/icons';
import { compactPersonName } from '@/shared/ui/person-presentation/compact-person-name';
import { useActionMenu } from '@/shared/ui/overflow-menu/use-action-menu';

import { workspaceShell, workspaceSystem } from '@/shared/config/workspace';
import type { NavigationProps } from './app-sidebar';
import type { WorkspaceLayers } from './use-workspace-layer';
import { matchesCommandKey, workspaceContext } from './workspace-navigation';

import styles from './app-shell.client.module.css';

const ROUTE_TITLES: ReadonlyArray<readonly [string, string]> = [
  ['/dashboard', 'Рабочий стол'],
  ['/approvals', 'Согласования'],
  ['/objects', 'Объекты'],
  ['/counterparties', 'Контрагенты'],
  ['/one-time-orders/calendar', 'Календарь разовых заказов'],
  ['/one-time-orders', 'Разовые заказы'],
  ['/accountability', 'Подотчёт'],
  ['/rubber-mats', 'Ковры'],
  ['/files', 'Файл'],
  ['/inventory', 'Расходники'],
  ['/equipment', 'Оборудование'],
  ['/tasks', 'Задачи'],
  ['/timesheet', 'Табель'],
  ['/visit-plans', 'План на день'],
  ['/candidates', 'Кандидаты'],
  ['/employees', 'Сотрудники'],
  ['/workforce-substitutions', 'Кадровые подмены'],
  ['/user-absences', 'Календарь'],
  ['/user-substitutions', 'Замещения'],
  ['/chats', 'Чаты'],
  ['/settings/notifications', 'Уведомления на устройстве'],
  ['/settings', 'Пользователи и доступы'],
];

function getRouteTitle(pathname: string): string {
  return ROUTE_TITLES.find(([route]) => pathname === route || pathname.startsWith(`${route}/`))?.[1] ?? 'Рабочая система';
}

function ChatIcon(): React.JSX.Element {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6.5 5.5h11A2.5 2.5 0 0 1 20 8v6.5a2.5 2.5 0 0 1-2.5 2.5h-5.2L8 20v-3H6.5A2.5 2.5 0 0 1 4 14.5V8a2.5 2.5 0 0 1 2.5-2.5Z" />
      <circle cx="9" cy="11.25" r="0.72" fill="currentColor" stroke="none" />
      <circle cx="15" cy="11.25" r="0.72" fill="currentColor" stroke="none" />
    </svg>
  );
}

type HeaderPanel = 'account' | 'create' | 'notifications' | 'search';

interface HeaderProps {
  mobileMenuOpen: boolean;
  onOpenMobileMenu: () => void;
  navigation: NavigationProps;
  layers: WorkspaceLayers;
  onPin: (id: string) => void;
  showDock: boolean;
}

export function AppHeader({
  mobileMenuOpen, onOpenMobileMenu, navigation, layers, onPin, showDock,
}: HeaderProps): React.JSX.Element {
  const pathname = usePathname();
  const router = useRouter();
  const { links, pins, unread: chatUnreadCount } = navigation;
  const { root, group } = workspaceContext(links, pathname);
  const nested = root && pathname !== root.href && !pathname.endsWith('/new') && !pathname.endsWith('/edit');
  const pinned = !!root && pins.includes(root.id);
  const searchOpen = layers.layer === 'search';
  const { user, logout, refreshUser } = useAuth();
  const accessRevision = useAccessRevision();
  const accessBlocked = useContext(AccessSnapshotBlockedContext);
  const [panel, setPanel] = useState<HeaderPanel | null>(null);
  const [avatarAccountId, setAvatarAccountId] = useState<string | null>(null);
  const searchTriggerRef = useRef<HTMLButtonElement>(null);
  const changePanel = useCallback((target: HeaderPanel, open: boolean): void => {
    setPanel((current) => open ? target : current === target ? null : current);
  }, []);
  const setNotificationsOpen = useCallback((open: boolean) => changePanel('notifications', open), [changePanel]);
  const accountOpen = !accessBlocked && panel === 'account';
  const accountMenu = useActionMenu(accountOpen, (open) => changePanel('account', open));
  const closeAccountMenu = (): void => {
    accountMenu.triggerRef.current?.focus({ preventScroll: true });
    changePanel('account', false);
  };
  const avatarOpen = Boolean(user && avatarAccountId === user.id);
  const canAccessChats = user?.capabilities?.canAccessChats ?? false;
  const canAccessSearch = Boolean(user) && user?.capabilities?.canAccessSearch !== false;
  const canAccessNotifications = Boolean(user) && user?.capabilities?.canAccessNotifications !== false;
  const notificationAccessSuspended = Boolean(user) && !canAccessNotifications;
  const [recoverNativeNotifications, setRecoverNativeNotifications] = useState(false);
  useEffect(() => {
    setRecoverNativeNotifications(notificationAccessSuspended
      && window.Notification?.permission === 'granted'
      && readBrowserNotificationsPreference());
  }, [notificationAccessSuspended]);
  useOpenAccessRefresh(notificationAccessSuspended && recoverNativeNotifications, undefined, true);
  const displayName = getUserDisplayName(user);
  const roleLabel = getUserRoleLabel(user?.roleCode);

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || accessBlocked || mobileMenuOpen || avatarOpen || !canAccessSearch) return;
      if (document.querySelector('dialog[open]')) return;
      if (workspaceShell && document.querySelector('[role="dialog"]:not(.command-dialog)')) return;
      const shortcut = workspaceShell ? matchesCommandKey(event)
        : (event.metaKey || event.ctrlKey) && event.key.toLocaleLowerCase() === 'k';
      if (!shortcut) return;
      event.preventDefault();
      if (event.repeat) return;
      if (workspaceShell) {
        setPanel(null);
        if (searchOpen) layers.close();
        else layers.open('search');
      } else setPanel(current => current === 'search' ? null : 'search');
    };
    document.addEventListener('keydown', handleShortcut);
    return () => document.removeEventListener('keydown', handleShortcut);
  }, [accessBlocked, avatarOpen, canAccessSearch, mobileMenuOpen, layers.close, layers.open, searchOpen]);

  useEffect(() => {
    setPanel(null);
  }, [accessBlocked, accessRevision, pathname]);

  return (
    <>
      <header className="app-header">
        <div className="app-header__context">
          {workspaceShell && nested ? (
            <Link href={root.href} replace className="workspace-back" aria-label="Назад" title="Назад"
              onNavigate={event => {
                // A direct link has no trusted previous route. Keep its registry fallback.
                const nav = (window as Window & { navigation?: {
                  currentEntry?: { index: number }; entries(): { url?: string }[];
                } }).navigation;
                const prev = nav?.entries()[(nav.currentEntry?.index ?? 0) - 1]?.url;
                if (!prev) return;
                const url = new URL(prev);
                if (url.origin !== location.origin || url.pathname === pathname || !workspaceContext(links, url.pathname).root) return;
                event.preventDefault();
                router.back();
              }}>
              <ChevronLeftIcon size={19} />
            </Link>
          ) : null}
          <IconButton
            className={styles.mobileMenuTrigger}
            aria-label="Открыть меню разделов"
            aria-haspopup="dialog"
            aria-expanded={mobileMenuOpen}
            aria-controls="mobile-navigation"
            onClick={(event) => {
              setPanel(null);
              event.currentTarget.focus({ preventScroll: true });
              onOpenMobileMenu();
            }}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
              <path d="M4.5 6.5h15m-15 5.5h15m-15 5.5h15" />
            </svg>
          </IconButton>
          {workspaceShell ? <>
            {(!nested || showDock) && <span className="workspace-logo">Clean<span>40</span></span>}
            {nested && group && <span className="workspace-trail">{group}<span aria-hidden="true">/</span></span>}
            <span className="app-header__title">{getRouteTitle(pathname)}</span>
            {root && <button type="button" className="workspace-pin" aria-pressed={pinned}
              aria-label={`${pinned ? 'Открепить' : 'Закрепить'} раздел «${root.label}»`}
              title={pinned ? 'Убрать из избранного' : 'Добавить в избранное'} onClick={() => onPin(root.id)}>
              <svg width="16" height="16" viewBox="0 0 20 20" fill={pinned ? 'currentColor' : 'none'} stroke="currentColor"
                strokeWidth="1.5" strokeLinejoin="round" aria-hidden="true">
                <path d="m10 1.8 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8L1.5 8l5.9-.9Z" />
              </svg>
            </button>}
          </> : <>
            <div className="app-header__title">{getRouteTitle(pathname)}</div>
            <div className="app-header__workspace-label">Service Ops CRM</div>
          </>}
        </div>

        {canAccessSearch ? <div className="app-header__command-zone">
          <GlobalCommandTrigger
            triggerRef={searchTriggerRef}
            onClick={() => { if (workspaceShell) { setPanel(null); layers.open('search'); } else changePanel('search', true); }}
          />
        </div> : null}

        <div className="app-header__actions">
          {workspaceShell && canAccessSearch && <button type="button" className="workspace-recent"
            aria-label="Недавние в поиске" title="Недавние" aria-haspopup="dialog"
            onClick={() => { setPanel(null); layers.open('search'); }}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M3 11a9 9 0 1 1 2.8 7M3 5v6h6M12 7v5l3 2" />
            </svg>
          </button>}
          <GlobalCreateMenu
            open={!accessBlocked && panel === 'create'}
            onOpenChange={(open) => changePanel('create', open)}
          />

          {canAccessChats && !showDock ? (
            <Link
              href="/chats"
              className={`app-header__icon-link app-header__icon-link--with-badge${pathname.startsWith('/chats') ? ' app-header__icon-link--active' : ''}`}
              aria-label={chatUnreadCount > 0 ? `Открыть чаты, непрочитанных: ${chatUnreadCount}` : 'Открыть чаты'}
              title="Чаты"
            >
              <ChatIcon />
              {chatUnreadCount > 0 ? (
                <span className="app-header__icon-badge">{chatUnreadCount > 99 ? '99+' : chatUnreadCount}</span>
              ) : null}
            </Link>
          ) : null}

          {canAccessNotifications ? <NotificationBell key={accessRevision}
            open={!accessBlocked && panel === 'notifications'} onOpenChange={setNotificationsOpen} /> : null}

          {user ? <span className="app-header__separator" aria-hidden="true" /> : null}

          {user ? (
            <div className="app-header__account" ref={accountMenu.rootRef}>
              <button
                ref={accountMenu.triggerRef}
                type="button"
                className="app-header__account-trigger"
                onClick={() => changePanel('account', !accountOpen)}
                onKeyDown={accountMenu.onTriggerKeyDown}
                aria-haspopup="menu"
                aria-expanded={accountOpen}
                aria-controls={accountOpen ? accountMenu.menuId : undefined}
                aria-label={`Профиль: ${displayName}`}
              >
                <UserAvatar fullName={displayName} size="small" variant={workspaceShell ? 'soft' : 'colored'} photoUrl={avatarPhotoUrl('/auth/me/avatar', user.avatarUpdatedAt)} />
                <span className="app-header__account-copy">
                  <span className="app-header__account-name">{workspaceShell ? displayName : compactPersonName(displayName)}</span>
                  <span className="app-header__account-role">{roleLabel}</span>
                </span>
                <span className="app-header__account-chevron"><ChevronDownIcon /></span>
              </button>

              {accountOpen ? (
                <div data-workspace-profile={workspaceSystem || undefined} className="app-header__account-menu" role="menu" aria-label="Профиль"
                  id={accountMenu.menuId} ref={accountMenu.menuRef}
                  onKeyDown={accountMenu.onMenuKeyDown} onBlur={accountMenu.onMenuBlur}>
                  <div className="app-header__account-summary" aria-hidden="true">
                    {workspaceSystem && <UserAvatar fullName={displayName} size="medium" photoUrl={avatarPhotoUrl('/auth/me/avatar', user.avatarUpdatedAt)} decorative />}
                    <strong>{displayName}</strong>
                    <span>{roleLabel}</span>
                  </div>
                  <button type="button" className="app-header__menu-link ui-inline" role="menuitem" tabIndex={-1} onClick={() => {
                    closeAccountMenu();
                    setAvatarAccountId(user.id);
                  }}>Изменить фото профиля</button>
                  {workspaceSystem && <Link className="app-header__menu-link ui-inline" href="/settings/notifications?section=profile"
                    role="menuitem" tabIndex={-1} onClick={closeAccountMenu}>Мой профиль</Link>}
                  <Link className="app-header__menu-link ui-inline" href="/settings/notifications" role="menuitem" tabIndex={-1} onClick={closeAccountMenu}>
                    Уведомления на устройстве
                  </Link>
                  {(user.roleCode === 'founder' || user.roleCodes.includes('founder')) && user.capabilities?.canManageUserAccess ? (
                    <Link className="app-header__menu-link ui-inline" href="/settings" role="menuitem" tabIndex={-1} onClick={closeAccountMenu}>
                      <CheckIcon size={18} />
                      Пользователи и доступы
                    </Link>
                  ) : null}
                  <button
                    type="button"
                    className="app-header__logout"
                    role="menuitem"
                    tabIndex={-1}
                    onClick={() => {
                      closeAccountMenu();
                      void logout();
                    }}
                  >
                    Выйти
                  </button>
                </div>
              ) : null}
              {avatarAccountId === user.id ? <AvatarPhotoDialog key={user.id} path="/auth/me/avatar"
                title="Фото профиля" name={displayName} currentPhoto={avatarPhotoUrl('/auth/me/avatar', user.avatarUpdatedAt)}
                returnFocusRef={accountMenu.triggerRef}
                onClose={() => setAvatarAccountId(null)} onSaved={() => refreshUser({ force: true })} /> : null}
            </div>
          ) : null}
        </div>
      </header>

      {canAccessSearch ? <GlobalCommandPalette key={accessRevision} open={!accessBlocked && (workspaceShell ? searchOpen : panel === 'search')}
        returnFocusRef={searchTriggerRef}
        onRun={workspaceShell ? layers.close : undefined}
        onOpenChange={(open) => { if (workspaceShell && !open) layers.close(); else changePanel('search', open); }} /> : null}
    </>
  );
}
