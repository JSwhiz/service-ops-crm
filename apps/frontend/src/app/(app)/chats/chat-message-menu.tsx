'use client';

import React, { useContext, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AccessSnapshotBlockedContext } from '@/shared/auth/access-snapshot-boundary';
import { useAccessRevision } from '@/shared/auth/use-access-revision';
import { getMessageMenuPosition } from './chat-menu-position';
import styles from './chat-ui.module.css';
import pilotStyles from './chat-telegram-pilot.module.css';

/** Presentation only: stays outside the scrolling/clipped message surface. */
export function ChatContextMenu({
  anchorId,
  kind = 'message',
  point,
  glass = false,
  reactions,
  onClose,
  children,
}: {
  anchorId: string;
  kind?: 'message' | 'room' | 'header';
  point?: { x: number; y: number };
  glass?: boolean;
  reactions?: React.ReactNode;
  onClose: () => void;
  children: React.ReactNode;
}): React.JSX.Element {
  const blocked = useContext(AccessSnapshotBlockedContext);
  const accessRevision = useAccessRevision();
  const openedRevision = useRef(accessRevision);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const suspended = blocked || openedRevision.current !== accessRevision;
  const messagePopover = glass && kind === 'message';
  const menuRef = useRef<HTMLDivElement>(null);
  const actionsRef = useRef<HTMLDivElement>(null);
  const reactionsRef = useRef<HTMLDivElement>(null);
  const [spotlight, setSpotlight] = useState<React.CSSProperties>();
  const [position, setPosition] = useState<React.CSSProperties>({
    visibility: 'hidden',
  });

  const selector = (): string => `[data-${kind}-id="${CSS.escape(anchorId)}"]`;

  useLayoutEffect(() => {
    if (suspended) { closeRef.current(); return; }
    const menu = menuRef.current;
    const anchor = document.querySelector<HTMLElement>(selector());
    if (!menu || !anchor) return;
    const place = (): void => {
      const rect = anchor.getBoundingClientRect();
      const viewport = window.visualViewport;
      const top = viewport?.offsetTop ?? 0;
      const left = viewport?.offsetLeft ?? 0;
      const height = viewport?.height ?? window.innerHeight;
      const width = viewport?.width ?? window.innerWidth;
      const margin = 12;
      if (messagePopover) {
        const compact = width <= 640;
        const heightOfReactions = reactionsRef.current?.offsetHeight ?? 0;
        const position = getMessageMenuPosition({
          anchor: rect,
          viewport: { left, top, right: left + width, bottom: top + height },
          menuWidth: compact ? 256 : 224,
          menuHeight: (actionsRef.current?.scrollHeight ?? 0) + heightOfReactions + (heightOfReactions ? 6 : 0),
          point,
          incoming: anchor.dataset.chatTone === 'incoming',
          compact,
        });
        setPosition({ visibility: 'visible', left: position.left, top: position.top, width: position.width,
          maxHeight: position.maxHeight, transformOrigin: position.transformOrigin });
        setSpotlight(compact ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height } : undefined);
        return;
      }
      const menuHeight = Math.min(menu.scrollHeight, height - 2 * margin);
      const sheet = width <= 640 && kind !== 'header';
      const menuWidth = Math.min(sheet ? 360 : glass ? 224 : 240, width - 2 * margin);
      const alignLeft = kind === 'room' || anchor.dataset?.chatTone === 'incoming';
      const below = point?.y ?? (glass ? rect.bottom + 4 : rect.top + 38);
      const fitsBelow = below + menuHeight <= top + height - margin;
      setPosition({
        visibility: 'visible',
        width: menuWidth,
        maxHeight: height - 2 * margin,
        transformOrigin: sheet ? 'center bottom' : `${alignLeft ? 'left' : 'right'} ${fitsBelow ? 'top' : 'bottom'}`,
        left: sheet ? left + (width - menuWidth) / 2 : Math.max(left + margin,
          Math.min(point?.x ?? (glass && alignLeft ? rect.left : rect.right - menuWidth), left + width - menuWidth - margin)),
        top: sheet ? top + height - menuHeight - margin : Math.max(top + margin,
          Math.min(fitsBelow ? below : (point?.y ?? rect.top) - menuHeight - 4, top + height - menuHeight - margin)),
      });
    };
    place();
    const focusFrame = window.requestAnimationFrame(() =>
      menu
        .querySelector<HTMLButtonElement>('button')
        ?.focus({ preventScroll: true }),
    );
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    window.visualViewport?.addEventListener('resize', place);
    const observer = messagePopover ? new ResizeObserver(place) : null;
    if (observer) {
      window.visualViewport?.addEventListener('scroll', place);
      observer.observe(menu);
      observer.observe(anchor);
    }
    return () => {
      observer?.disconnect();
      window.cancelAnimationFrame(focusFrame);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
      window.visualViewport?.removeEventListener('resize', place);
      if (observer) window.visualViewport?.removeEventListener('scroll', place);
    };
  }, [anchorId, kind, suspended, glass, point, messagePopover]);

  // Body portals are outside the concealed shell DOM. This menu has no private
  // form state: discard its old intent instead of restoring it after regrant.
  if (suspended) return <></>;

  const contents = <div
      ref={menuRef}
      data-chat-message-popover={messagePopover || undefined}
      className={messagePopover ? pilotStyles.messagePopover : `chat-message-menu ${styles.messageMenu}${glass ? ` ${pilotStyles.messageMenu}` : ''}`}
      style={position}
      role="menu"
      aria-label={kind === 'message' ? 'Действия с сообщением' : 'Действия с чатом'}
      onKeyDown={(event) => {
        const items = Array.from(
          event.currentTarget.querySelectorAll<HTMLButtonElement>(
            'button:not(:disabled)',
          ),
        );
        const index = items.indexOf(
          document.activeElement as HTMLButtonElement,
        );
        if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
          if (!items.length) return;
          event.preventDefault();
          const next =
            event.key === 'Home'
              ? 0
              : event.key === 'End'
                ? items.length - 1
                : (index +
                    (event.key === 'ArrowDown' ? 1 : -1) +
                    items.length) %
                  items.length;
          items[next]?.focus();
        } else if (event.key === 'Escape' || event.key === 'Tab') {
          if (event.key === 'Escape') event.preventDefault();
          const anchor = document.querySelector<HTMLElement>(selector());
          (anchor?.querySelector<HTMLButtonElement>('.chat-message__more') ?? anchor)?.focus({ preventScroll: true });
          onClose();
        }
      }}
    >
      {messagePopover ? <>
        {reactions ? <div className={pilotStyles.reactionPopover} role="presentation" ref={reactionsRef}>{reactions}</div> : null}
        <div className={`${styles.messageMenu} ${pilotStyles.messageMenu} ${pilotStyles.messageCommands}`} role="presentation" ref={actionsRef}>{children}</div>
      </> : children}
    </div>;
  return createPortal(spotlight ? <>
    <div aria-hidden="true" className={pilotStyles.messageSpotlight} style={spotlight} />
    {contents}
  </> : contents, document.body);
}
