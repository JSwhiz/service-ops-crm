'use client';

import React, { useLayoutEffect, useRef } from 'react';
import { Button, IconButton } from '@/shared/ui/foundation';
import { ChatIcon } from './chat-icon';
import pilot from './chat-telegram-pilot.module.css';

export type ChatInfoTab = 'members' | 'media' | 'files';

const infoTabs = [
  { value: 'members', label: 'Участники', icon: 'people' },
  { value: 'media', label: 'Медиа', icon: 'gallery' },
  { value: 'files', label: 'Файлы', icon: 'file' },
] as const;

/** Non-modal chat panel: the conversation remains available, with no focus trap. */
export function ChatInfoPanel({ children, heading, tab, busy, onTabChange, onClose }: {
  children: React.ReactNode;
  heading: React.ReactNode;
  tab: ChatInfoTab | 'search';
  busy: boolean;
  onTabChange: (tab: ChatInfoTab) => void;
  onClose: () => void;
}): React.JSX.Element {
  const closeRef = useRef<HTMLButtonElement>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const firstTabRef = useRef(tab);
  useLayoutEffect(() => {
    const active = document.activeElement;
    // React development mode replays layout effects; do not capture our close button on replay.
    if (!triggerRef.current) {
      const searchTrigger = firstTabRef.current === 'search'
        ? document.querySelector<HTMLElement>('[data-chat-part=search-toggle]')
        : null;
      triggerRef.current = searchTrigger?.getClientRects().length ? searchTrigger
        : active instanceof HTMLElement && active.matches('button, a, [role=button]')
          ? active
          : document.querySelector<HTMLElement>('[data-chat-part=identity]');
    }
    if (firstTabRef.current !== 'search') closeRef.current?.focus({ preventScroll: true });
  }, []);
  const close = (): void => {
    if (busy) return;
    const trigger = triggerRef.current;
    onClose();
    requestAnimationFrame(() => { if (trigger?.isConnected) trigger.focus({ preventScroll: true }); });
  };
  return <aside id="chat-info-panel" className={pilot.infoPanel} data-chat-part="info-panel" data-tab={tab} aria-label={tab === 'search' ? 'Поиск в переписке' : 'Информация о чате'}
    aria-busy={busy || undefined}
    onKeyDown={event => {
      if (event.key !== 'Escape' || event.defaultPrevented || busy) return;
      // The attachment viewer's modal dialog handles its own Escape key.
      if (event.target instanceof Element && event.target.closest('dialog[open]')) return;
      event.preventDefault();
      close();
    }}>
    <header className={pilot.infoHeader}>
      {heading}
      <IconButton ref={closeRef} aria-label={tab === 'search' ? 'Закрыть поиск по переписке' : 'Закрыть информацию о чате'} disabled={busy} onClick={close}><ChatIcon name="close" /></IconButton>
    </header>
    {tab !== 'search' ? (
      <div className={pilot.infoTabs} role="group" aria-label="Разделы информации о чате">
        {infoTabs.map(({ value, label, icon }) => (
          <Button key={value} variant="ghost" aria-pressed={tab === value} disabled={busy} onClick={() => onTabChange(value)}>
            <ChatIcon name={icon} />
            {label}
          </Button>
        ))}
      </div>
    ) : null}
    <div className={pilot.infoBody}>{children}</div>
  </aside>;
}
