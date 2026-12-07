'use client';

import React, { useLayoutEffect, useRef } from 'react';
import { Dialog } from '@/shared/ui/overlays/overlays';
import { IconButton } from '@/shared/ui/foundation';
import { ChatIcon } from './chat-icon';
import styles from './chat-ui.module.css';
import pilot from './chat-telegram-pilot.module.css';

/** Non-modal pilot panel: the conversation remains available, with no focus trap. */
function InfoPanel({ children, busy, onClose }: {
  children: React.ReactNode;
  busy: boolean;
  onClose: () => void;
}): React.JSX.Element {
  const closeRef = useRef<HTMLButtonElement>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const active = document.activeElement;
    // React development mode replays layout effects; do not capture our close button on replay.
    if (!triggerRef.current) {
      triggerRef.current = active instanceof HTMLElement && active.matches('button, a, [role=button]')
        ? active
        : document.querySelector<HTMLElement>('[data-chat-part=identity]');
    }
    closeRef.current?.focus({ preventScroll: true });
  }, []);
  const close = (): void => {
    if (busy) return;
    const trigger = triggerRef.current;
    onClose();
    queueMicrotask(() => { if (trigger?.isConnected) trigger.focus({ preventScroll: true }); });
  };
  return <aside className={pilot.infoPanel} data-chat-part="info-panel" aria-label="Информация о чате"
    aria-busy={busy || undefined}
    onKeyDown={event => {
      if (event.key === 'Escape' && !event.defaultPrevented && !busy) {
        event.preventDefault();
        close();
      }
    }}>
    <header className={pilot.infoHeader}>
      <strong>Информация о чате</strong>
      <IconButton ref={closeRef} aria-label="Закрыть информацию о чате" disabled={busy} onClick={close}><ChatIcon name="close" /></IconButton>
    </header>
    <div className={pilot.infoBody}>{children}</div>
  </aside>;
}

export function ChatInfoFrame({ glass, busy, onOpenChange, children }: {
  glass: boolean;
  busy: boolean;
  title: string;
  onOpenChange: (open: boolean) => void;
  children: React.ReactNode;
}): React.JSX.Element {
  return glass ? <InfoPanel busy={busy} onClose={() => onOpenChange(false)}>{children}</InfoPanel> :
    <Dialog open title="Информация о чате" className={styles.dialog} busy={busy} onOpenChange={onOpenChange}>{children}</Dialog>;
}
