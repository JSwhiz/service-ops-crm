'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import React, { useCallback, useContext, useEffect, useRef, useState } from 'react';

import { listChatRooms } from '@/entities/chat/api/chat-client';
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
import { CheckIcon, ChevronDownIcon } from '@/shared/ui/icons/icons';
import { compactPersonName } from '@/shared/ui/person-presentation/compact-person-name';
import { useActionMenu } from '@/shared/ui/overflow-menu/use-action-menu';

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

export function AppHeader({ mobileMenuOpen, onOpenMobileMenu }: { mobileMenuOpen: boolean; onOpenMobileMenu: () => void }): React.JSX.Element {
  const pathname = usePathname();
  const { user, logout, refreshUser } = useAuth();
  const accessRevision = useAccessRevision();
  const accessBlocked = useContext(AccessSnapshotBlockedContext);
  const [panel, setPanel] = useState<HeaderPanel | null>(null);
  const [avatarAccountId, setAvatarAccountId] = useState<string | null>(null);
  const [chatUnread, setChatUnread] = useState<{ revision: string; count: number } | null>(null);
  const chatUnreadCount = chatUnread?.revision === accessRevision ? chatUnread.count : 0;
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
      if (!accessBlocked && !mobileMenuOpen && !avatarOpen && canAccessSearch
        && !document.querySelector('dialog[open]')
        && (event.metaKey || event.ctrlKey) && event.key.toLocaleLowerCase() === 'k') {
        event.preventDefault();
        if (!event.repeat) setPanel((current) => current === 'search' ? null : 'search');
      }
    };
    document.addEventListener('keydown', handleShortcut);
    return () => document.removeEventListener('keydown', handleShortcut);
  }, [accessBlocked, avatarOpen, canAccessSearch, mobileMenuOpen]);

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
          setChatUnread({ revision: accessRevision, count: rooms.reduce((total, room) => total + Math.max(0, room.unreadCount), 0) });
        })
        .catch(() => undefined);
    };

    refreshUnreadCount();
    const timer = window.setInterval(refreshUnreadCount, 30_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [accessRevision, canAccessChats, pathname]);

  useEffect(() => {
    setPanel(null);
  }, [accessBlocked, accessRevision, pathname]);

  return (
    <>
      <header className="app-header">
        <div className="app-header__context">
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
          <div className="app-header__title">{getRouteTitle(pathname)}</div>
          <div className="app-header__workspace-label">Service Ops CRM</div>
        </div>

        {canAccessSearch ? <div className="app-header__command-zone">
          <GlobalCommandTrigger
            triggerRef={searchTriggerRef}
            onClick={() => changePanel('search', true)}
          />
        </div> : null}

        <div className="app-header__actions">
          <GlobalCreateMenu
            open={!accessBlocked && panel === 'create'}
            onOpenChange={(open) => changePanel('create', open)}
          />

          {canAccessChats ? (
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
                <UserAvatar fullName={displayName} size="small" photoUrl={avatarPhotoUrl('/auth/me/avatar', user.avatarUpdatedAt)} />
                <span className="app-header__account-copy">
                  <span className="app-header__account-name">{compactPersonName(displayName)}</span>
                  <span className="app-header__account-role">{roleLabel}</span>
                </span>
                <span className="app-header__account-chevron"><ChevronDownIcon /></span>
              </button>

              {accountOpen ? (
                <div className="app-header__account-menu" role="menu" aria-label="Профиль"
                  id={accountMenu.menuId} ref={accountMenu.menuRef}
                  onKeyDown={accountMenu.onMenuKeyDown} onBlur={accountMenu.onMenuBlur}>
                  <div className="app-header__account-summary" aria-hidden="true">
                    <strong>{displayName}</strong>
                    <span>{roleLabel}</span>
                  </div>
                  <button type="button" className="app-header__menu-link ui-inline" role="menuitem" tabIndex={-1} onClick={() => {
                    closeAccountMenu();
                    setAvatarAccountId(user.id);
                  }}>Изменить фото профиля</button>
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

      {canAccessSearch ? <GlobalCommandPalette key={accessRevision} open={!accessBlocked && panel === 'search'}
        returnFocusRef={searchTriggerRef} onOpenChange={(open) => changePanel('search', open)} /> : null}
    </>
  );
}
