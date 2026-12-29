'use client';

import Link from 'next/link';

import { workspaceOperations } from '@/shared/config/workspace';

import { useRouter } from 'next/navigation';
import React, { useCallback, useEffect, useId, useRef, useState, useTransition } from 'react';

import { buildChatRealtimeUrl, listChatRooms } from '@/entities/chat/api/chat-client';
import { dismissNotification, getNotificationUnreadCount, listNotifications, markAllNotificationsRead, markNotificationRead } from '@/entities/notification/api/notification-client';
import type { AppNotification, NotificationListResponse } from '@/entities/notification/model/notification.types';
import { ApiError, fetcher } from '@/shared/api/fetcher';
import { useOpenAccessRefresh } from '@/shared/auth/use-open-access-refresh';
import { Alert, Button, IconButton } from '@/shared/ui/foundation';
import { CloseIcon } from '@/shared/ui/icons/icons';
import { getSafeLocalTarget } from '@/shared/lib/safe-local-target';

import styles from './notification-bell.module.css';

function BellIcon(): React.JSX.Element {
  return (
    <svg
      className="notification-bell__icon"
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M7.5 10.2a4.5 4.5 0 0 1 9 0c0 4.3 1.75 5.55 1.75 5.55H5.75S7.5 14.5 7.5 10.2Z" />
      <path d="M10.2 18.1a2 2 0 0 0 3.6 0" />
    </svg>
  );
}

const BROWSER_NOTIFICATIONS_PREFERENCE = 'crm-browser-notifications';

export function readBrowserNotificationsPreference(): boolean {
  try {
    return window.localStorage.getItem(BROWSER_NOTIFICATIONS_PREFERENCE) === 'true';
  } catch {
    return false;
  }
}

function persistBrowserNotificationsPreference(enabled: boolean): void {
  try {
    window.localStorage.setItem(BROWSER_NOTIFICATIONS_PREFERENCE, String(enabled));
  } catch {
    // The choice can still apply in this tab when storage is unavailable.
  }
}

function isUnavailable(error: unknown): boolean {
  return error instanceof ApiError && (error.statusCode === 403 || error.statusCode === 404);
}

const PAGE_SIZE = 15;
type ListRequest = { kind: 'append' | 'replace'; throughPage: number };

const OPEN_ERRORS = {
  open: 'Не удалось открыть уведомление. Попробуйте ещё раз.',
  read: 'Не удалось отметить уведомление прочитанным. Попробуйте ещё раз.',
  dismiss: 'Не удалось скрыть уведомление. Попробуйте открыть его ещё раз.',
};

export function NotificationBell({ open, onOpenChange }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}): React.JSX.Element {
  const router = useRouter();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const titleId = useId();
  const [hasNativeNotifications, setHasNativeNotifications] = useState(false);
  useOpenAccessRefresh(open || hasNativeNotifications, undefined, hasNativeNotifications);
  const [confirmedCount, setCount] = useState<number | null>(null);
  const count = confirmedCount ?? 0;
  const [list, setList] = useState<NotificationListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [listFailure, setListFailure] = useState<ListRequest | null>(null);
  const [pendingTarget, setPendingTarget] = useState<{ id: string; href: string } | null>(null);
  const [navigating, startNavigation] = useTransition();
  const [toasts, setToasts] = useState<AppNotification[]>([]);
  const [browserPermission, setBrowserPermission] = useState<NotificationPermission | 'unsupported'>('default');
  const [browserNotificationsEnabled, setBrowserNotificationsEnabled] = useState(false);
  const seenNotificationIds = useRef(new Set<string>());
  const dismissedIds = useRef(new Set<string>());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const listRequest = useRef(0);
  const listOpen = useRef(false);
  const loadedPages = useRef(0);
  const unreadRequest = useRef(0);
  const listLoading = useRef(false);

  const refreshCount = useCallback(async (): Promise<void> => {
    const request = ++unreadRequest.current;
    try {
      const { count } = await getNotificationUnreadCount();
      if (request === unreadRequest.current) setCount(count);
    } catch {
      // Keep the most recent count until the next successful refresh.
    }
  }, []);

  const loadList = useCallback(async (next: ListRequest): Promise<void> => {
    if (!listOpen.current || (next.kind === 'append' && listLoading.current)) return;
    const request = ++listRequest.current;
    listLoading.current = true;
    setLoading(true);
    setListFailure(null);
    try {
      const firstPage = next.kind === 'append' ? next.throughPage : 1;
      const pages = await Promise.all(Array.from(
        { length: next.throughPage - firstPage + 1 },
        (_, index) => listNotifications(firstPage + index, PAGE_SIZE),
      ));
      if (request !== listRequest.current) return;
      const last = pages[pages.length - 1]!;
      const entries = pages.flatMap((page) => page.items);
      setList((current) => {
        const previous = next.kind === 'append' ? current?.items ?? [] : [];
        const items = new Map([...previous, ...entries].map((item) => [item.id, item]));
        return { ...last, items: Array.from(items.values()).filter((item) => !dismissedIds.current.has(item.id)) };
      });
      loadedPages.current = Math.min(last.page, Math.max(1, last.totalPages));
    } catch {
      if (request === listRequest.current) setListFailure(next);
    } finally {
      if (request === listRequest.current) {
        listLoading.current = false;
        setLoading(false);
      }
    }
  }, []);

  const refreshList = useCallback((): void => {
    if (loadedPages.current > 0) void loadList({ kind: 'replace', throughPage: loadedPages.current });
  }, [loadList]);

  useEffect(() => {
    const refresh = (): void => { void refreshCount(); };
    refresh();
    const timer = window.setInterval(refresh, 30_000);
    return () => { unreadRequest.current += 1; window.clearInterval(timer); };
  }, [refreshCount]);

  useEffect(() => {
    if (!open) return;
    listOpen.current = true;
    setList(null);
    void loadList({ kind: 'replace', throughPage: 1 });
    return () => {
      listOpen.current = false;
      loadedPages.current = 0;
      listLoading.current = false;
      listRequest.current += 1;
    };
  }, [loadList, open]);

  const hasOlder = Boolean(list && list.page < list.totalPages);
  const loadOlder = useCallback((): void => {
    if (hasOlder && !listFailure && !busyRef.current && !listLoading.current) {
      void loadList({ kind: 'append', throughPage: loadedPages.current + 1 });
    }
  }, [hasOlder, listFailure, loadList]);

  useEffect(() => {
    const root = scrollRef.current;
    const sentinel = moreRef.current;
    if (!open || !root || !sentinel || loading || busy || listFailure || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) loadOlder();
    }, { root, rootMargin: '0px 0px 120px' });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [busy, listFailure, loadOlder, loading, open]);

  const removeFromList = useCallback(async (id: string): Promise<void> => {
    await dismissNotification(id);
    const active = document.activeElement;
    if (panelRef.current?.contains(active)) {
      panelRef.current.focus({ preventScroll: true });
    } else if (rootRef.current?.contains(active) && active?.closest('.notification-toast')) {
      triggerRef.current?.focus({ preventScroll: true });
    }
    dismissedIds.current.add(id);
    setList((current) => current && { ...current, items: current.items.filter((entry) => entry.id !== id) });
    setToasts((current) => current.filter((entry) => entry.id !== id));
  }, []);

  const openNotification = useCallback(async (item: AppNotification): Promise<void> => {
    if (busyRef.current || dismissedIds.current.has(item.id)) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    let stage: keyof typeof OPEN_ERRORS = 'open';
    let waitingForRoute = false;
    try {
      const target = item.targetUrl ? getSafeLocalTarget(item.targetUrl) : null;
      if (item.targetUrl && !target) throw new Error('Ссылка уведомления недоступна.');
      const entityPath = target && /^\/(objects|one-time-orders|tasks|candidates|employees)\/([^/?#]+)/.exec(target);
      if (entityPath) await fetcher(`/${entityPath[1]}/${entityPath[2]}`, { method: 'GET' });
      if (target?.startsWith('/visit-plans?')) await fetcher(target, { method: 'GET' });
      if (target?.startsWith('/chats?')) {
        const roomId = new URL(target, window.location.origin).searchParams.get('roomId');
        const activeRooms = await listChatRooms({ view: 'active' });
        if (!activeRooms.some((room) => room.id === roomId)) {
          setError('Чат недоступен или находится в архиве. Уведомление осталось в списке.');
          onOpenChange(true);
          return;
        }
      }

      if (!item.readAt) {
        stage = 'read';
        const read = await markNotificationRead(item.id);
        setList((current) => current && { ...current, items: current.items.map((entry) => entry.id === item.id ? read : entry) });
        void refreshCount();
      }

      if (target) {
        setPendingTarget({ id: item.id, href: target });
        startNavigation(() => router.push(target));
        waitingForRoute = true;
        return;
      }

      stage = 'dismiss';
      await removeFromList(item.id);
      refreshList();
    } catch (caught) {
      onOpenChange(true);
      setError(stage === 'open' && isUnavailable(caught)
        ? 'Карточка недоступна: у вас нет доступа или запись удалена.'
        : OPEN_ERRORS[stage]);
    } finally {
      if (!waitingForRoute) {
        busyRef.current = false;
        setBusy(false);
      }
    }
  }, [onOpenChange, refreshCount, refreshList, removeFromList, router, startNavigation]);

  useEffect(() => {
    if (!pendingTarget || navigating) return;
    let observer: MutationObserver | undefined;
    const finish = (): void => {
      // The target may guard a URL change while an edit confirmation is open.
      if (document.querySelector('dialog[open]')) {
        if (!observer) {
          observer = new MutationObserver(() => {
            window.cancelAnimationFrame(frame);
            frame = window.requestAnimationFrame(finish);
          });
          observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] });
        }
        return;
      }

      observer?.disconnect();
      setPendingTarget(null);
      if (window.location.href !== new URL(pendingTarget.href, window.location.origin).href) {
        setError(OPEN_ERRORS.open);
        onOpenChange(true);
        busyRef.current = false;
        setBusy(false);
        return;
      }

      if (rootRef.current?.contains(document.activeElement)) triggerRef.current?.focus({ preventScroll: true });
      onOpenChange(false);
      void removeFromList(pendingTarget.id).catch(() => {
        setError('Карточка открыта, но уведомление не удалось скрыть.');
      }).finally(() => {
        busyRef.current = false;
        setBusy(false);
        refreshList();
      });
    };
    let frame = window.requestAnimationFrame(finish);
    return () => {
      window.cancelAnimationFrame(frame);
      observer?.disconnect();
    };
  }, [navigating, onOpenChange, pendingTarget, refreshList, removeFromList]);

  useEffect(() => {
    if (!('Notification' in window)) {
      setBrowserPermission('unsupported');
      return;
    }
    setBrowserPermission(window.Notification.permission);
    setBrowserNotificationsEnabled(readBrowserNotificationsPreference());
  }, []);

  useEffect(() => {
    let stopped = false;
    let retryTimer: number | undefined;
    let socket: WebSocket | null = null;
    const nativeNotifications = new Map<Notification, number>();
    setHasNativeNotifications(false);
    const closeNative = (notification: Notification): void => {
      const timer = nativeNotifications.get(notification);
      if (timer === undefined) return;
      window.clearTimeout(timer);
      nativeNotifications.delete(notification);
      if (!stopped && nativeNotifications.size === 0) setHasNativeNotifications(false);
      notification.close();
    };
    const connect = (): void => {
      if (stopped) return;
      socket = new WebSocket(buildChatRealtimeUrl());
      socket.onmessage = (message): void => {
        if (stopped) return;
        try {
          const event = JSON.parse(String(message.data)) as {
            type?: string;
            payload?: AppNotification;
          };
          if (event.type !== 'notification.created' || !event.payload?.id) return;
          const item = { ...event.payload, readAt: null };
          void refreshCount();
          if (!busyRef.current && !listLoading.current) refreshList();
          if (!seenNotificationIds.current.has(item.id)) {
            seenNotificationIds.current.add(item.id);
            setToasts((current) => [...current, item].slice(-3));
            window.setTimeout(() => setToasts((current) => current.filter((entry) => entry.id !== item.id)), 6_000);
            if (document.hidden && browserNotificationsEnabled && window.Notification.permission === 'granted') {
              const browserNotification = new window.Notification(item.title, { body: item.body ?? undefined });
              const expiry = window.setTimeout(() => closeNative(browserNotification), 30_000);
              nativeNotifications.set(browserNotification, expiry);
              setHasNativeNotifications(true);
              browserNotification.onclose = () => {
                window.clearTimeout(expiry);
                nativeNotifications.delete(browserNotification);
                if (!stopped && nativeNotifications.size === 0) setHasNativeNotifications(false);
              };
              browserNotification.onclick = () => {
                if (stopped || !nativeNotifications.has(browserNotification)) return;
                window.focus();
                void openNotification(item);
                closeNative(browserNotification);
              };
            }
          }
        } catch {
          // Ignore malformed or unrelated realtime frames.
        }
      };
      socket.onclose = () => {
        if (!stopped) retryTimer = window.setTimeout(connect, 3_000);
      };
      socket.onerror = () => socket?.close();
    };
    connect();
    return () => {
      stopped = true;
      if (retryTimer !== undefined) window.clearTimeout(retryTimer);
      socket?.close();
      // The header remounts this component when the access revision changes.
      for (const notification of nativeNotifications.keys()) closeNative(notification);
    };
  }, [browserNotificationsEnabled, openNotification, refreshCount, refreshList]);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: PointerEvent): void => {
      if (!rootRef.current?.contains(event.target as Node)) {
        onOpenChange(false);
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);

    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
    };
  }, [onOpenChange, open]);

  const dismiss = async (item: AppNotification): Promise<void> => {
    if (busyRef.current || !item.readAt || dismissedIds.current.has(item.id)) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await removeFromList(item.id);
      refreshList();
    } catch {
      setError('Не удалось скрыть уведомление. Попробуйте ещё раз.');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const markAllRead = async (): Promise<void> => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await markAllNotificationsRead();
      if (panelRef.current?.contains(document.activeElement)) panelRef.current.focus({ preventScroll: true });
      await refreshCount();
      refreshList();
    } catch {
      setError('Не удалось прочитать уведомления. Попробуйте ещё раз.');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const requestBrowserPermission = (): void => {
    if (!('Notification' in window)) return;
    if (browserNotificationsEnabled) {
      setBrowserNotificationsEnabled(false);
      persistBrowserNotificationsPreference(false);
      return;
    }
    const request = window.Notification.permission === 'default'
      ? window.Notification.requestPermission()
      : Promise.resolve(window.Notification.permission);
    void request.then((permission) => {
      setBrowserPermission(permission);
      const enabled = permission === 'granted';
      setBrowserNotificationsEnabled(enabled);
      persistBrowserNotificationsPreference(enabled);
    });
  };

  const items = list?.items.filter((item) => !dismissedIds.current.has(item.id)) ?? [];

  return (
    <div className="notification-bell" data-ops={workspaceOperations ? 'bell' : undefined} ref={rootRef} onKeyDown={(event) => {
      if (open && event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        triggerRef.current?.focus({ preventScroll: true });
        onOpenChange(false);
      }
    }} onBlur={(event) => {
      if (open && event.relatedTarget && !rootRef.current?.contains(event.relatedTarget)) onOpenChange(false);
    }}>
      <button
        ref={triggerRef}
        type="button"
        className="notification-bell__trigger"
        onClick={() => onOpenChange(!open)}
        aria-label={workspaceOperations && confirmedCount === null ? 'Уведомления' : `Уведомления, непрочитанных: ${count}`}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        title="Уведомления"
      >
        <BellIcon />
        {count > 0 ? <span className="notification-bell__badge" aria-hidden="true">{count > 99 ? '99+' : count}</span> : null}
      </button>

      {open ? (
        <div className="notification-popover" id={panelId} ref={panelRef} role="region" aria-labelledby={titleId} tabIndex={-1}>
          <div className="notification-popover__header">
            <div className={styles.title}>
              <strong id={titleId}>Уведомления</strong>
              {count > 0 ? <span>Непрочитанных: {count}</span> : null}
            </div>
            {count > 0 ? (
              <Button aria-disabled={busy} onClick={() => void markAllRead()}>
                Прочитать все
              </Button>
            ) : null}
          </div>
          {workspaceOperations && <IconButton className="ops-close" aria-label="Закрыть уведомления" onClick={() => {
            triggerRef.current?.focus({ preventScroll: true });
            onOpenChange(false);
          }}><CloseIcon /></IconButton>}
          {browserPermission !== 'unsupported' && browserPermission !== 'denied' ? (
            <button type="button" className="notification-browser-permission" onClick={requestBrowserPermission}>
              {browserNotificationsEnabled ? 'Отключить уведомления браузера' : 'Включить уведомления браузера'}
            </button>
          ) : browserPermission === 'denied' ? (
            <div className="notification-browser-permission" role="status">Уведомления сайта отключены в браузере. {workspaceOperations && <Link href="/settings/notifications" onClick={() => onOpenChange(false)}>Настройки устройства</Link>}</div>
          ) : null}
          <div className="notification-popover__list" ref={scrollRef}>
            {error ? <Alert tone="warning" role="alert">{error}</Alert> : null}
            {items.map((item) => (
              <div key={item.id} className={styles.row}>
                <button type="button" className={item.readAt ? 'notification-item' : 'notification-item notification-item--unread'}
                  aria-disabled={busy} onClick={() => void openNotification(item)}>
                  <strong>{item.title}</strong>
                  {item.body ? <span>{item.body}</span> : null}
                  <small>
                    {workspaceOperations && !item.readAt && <span className="ops-unread">Новое · </span>}
                    <time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString('ru-RU')}</time>
                  </small>
                </button>
                {item.readAt ? <IconButton aria-label={`Скрыть уведомление: ${item.title}`} aria-disabled={busy}
                  onClick={() => void dismiss(item)}><CloseIcon /></IconButton> : null}
              </div>
            ))}
            {listFailure ? <div className={styles.loadError}>
              <Alert tone="warning" role="alert">Не удалось загрузить уведомления.</Alert>
              <Button onClick={() => {
                panelRef.current?.focus({ preventScroll: true });
                void loadList(listFailure);
              }}>Повторить</Button>
            </div> : null}
            {loading ? <div className={items.length ? styles.loadingMore : 'ui-text-muted'} role="status">Загрузка…</div> : null}
            {!loading && !listFailure && !error && items.length === 0 ? <div className="ui-text-muted" role="status">Уведомлений пока нет.</div> : null}
            {hasOlder ? <div ref={moreRef} className={styles.more}>
              {!loading && !listFailure && typeof IntersectionObserver === 'undefined'
                ? <Button aria-disabled={busy} onClick={loadOlder}>Загрузить ещё</Button>
                : null}
            </div> : null}
          </div>
        </div>
      ) : null}
      <div className="notification-toast-stack" aria-live="polite" aria-relevant="additions">
        {toasts.map((item) => (
          <button type="button" key={item.id} className="notification-toast" aria-disabled={busy}
            onClick={() => void openNotification(item)}>
            <strong>{item.title}</strong>
            {item.body ? <span>{item.body}</span> : null}
          </button>
        ))}
      </div>
    </div>
  );
}
