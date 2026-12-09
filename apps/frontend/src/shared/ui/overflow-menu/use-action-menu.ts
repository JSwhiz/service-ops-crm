'use client';

import { useEffect, useId, useLayoutEffect, useRef } from 'react';
import type { FocusEvent, KeyboardEvent } from 'react';

function getMenuItems(menu: HTMLDivElement | null): HTMLElement[] {
  return Array.from(menu?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])') ?? []);
}

export function useActionMenu(open: boolean, onOpenChange: (open: boolean) => void) {
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const startAtEnd = useRef(false);

  useLayoutEffect(() => {
    if (!open) return;
    const items = getMenuItems(menuRef.current);
    items[startAtEnd.current ? items.length - 1 : 0]?.focus();
    startAtEnd.current = false;
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const dismissOutside = (event: PointerEvent): void => {
      if (!rootRef.current?.contains(event.target as Node)) onOpenChange(false);
    };
    document.addEventListener('pointerdown', dismissOutside);
    return () => document.removeEventListener('pointerdown', dismissOutside);
  }, [onOpenChange, open]);

  const onTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>): void => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const last = event.key === 'ArrowUp';
    if (open) {
      const items = getMenuItems(menuRef.current);
      items[last ? items.length - 1 : 0]?.focus();
      return;
    }
    startAtEnd.current = last;
    onOpenChange(true);
  };

  const onMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape' || event.key === 'Tab') {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
      }
      triggerRef.current?.focus({ preventScroll: true });
      onOpenChange(false);
      return;
    }

    const items = getMenuItems(menuRef.current);
    const index = items.indexOf(document.activeElement as HTMLElement);
    const last = items.length - 1;
    let next: number;
    switch (event.key) {
      case 'ArrowDown': next = index === last ? 0 : index + 1; break;
      case 'ArrowUp': next = index <= 0 ? last : index - 1; break;
      case 'Home': next = 0; break;
      case 'End': next = last; break;
      default: return;
    }
    event.preventDefault();
    items[next]?.focus();
  };

  const onMenuBlur = (event: FocusEvent<HTMLDivElement>): void => {
    if (event.relatedTarget && !rootRef.current?.contains(event.relatedTarget)) onOpenChange(false);
  };

  return { rootRef, triggerRef, menuRef, menuId, onTriggerKeyDown, onMenuKeyDown, onMenuBlur };
}
