'use client';

import { useEffect, useRef, type MouseEvent, type PointerEvent, type TouchEvent } from 'react';
import { getPhotoSwipeDirection, type LensPoint } from './file-viewer-geometry';

const DOUBLE_TAP_INTERVAL = 300;
const TAP_MOVEMENT = 12;
const DOUBLE_TAP_DISTANCE = 36;
type TouchPoint = LensPoint & { at: number };

function getImageTouches(event: TouchEvent<HTMLDivElement>) {
  return Array.from(event.touches).filter(touch => event.currentTarget.contains(touch.target as Node));
}

export function usePhotoViewerGestures({ scope, enabled, allowSwipe, allowZoom, zoomScale, onSwipe, onTap, onZoom, onPinch }: {
  scope: string;
  enabled: boolean;
  allowSwipe: boolean;
  allowZoom: boolean;
  zoomScale: number;
  onSwipe: (direction: -1 | 1) => void;
  onTap: () => void;
  onZoom: (point: LensPoint) => void;
  onPinch: (scale: number, point: LensPoint) => void;
}) {
  const start = useRef<(TouchPoint & { id: number }) | null>(null);
  const lastTap = useRef<TouchPoint | null>(null);
  const tapTimer = useRef<number | null>(null);
  const lastTouch = useRef(-Infinity);
  const pinch = useRef<{ distance: number; scale: number; point: LensPoint } | null>(null);

  function clearTap(): void {
    if (tapTimer.current !== null) window.clearTimeout(tapTimer.current);
    tapTimer.current = null;
    lastTap.current = null;
  }

  function scheduleTap(): void {
    tapTimer.current = window.setTimeout(() => { clearTap(); onTap(); }, DOUBLE_TAP_INTERVAL);
  }

  useEffect(() => () => {
    start.current = null;
    pinch.current = null;
    clearTap();
  }, [scope, enabled]);

  return {
    onTouchStart(event: TouchEvent<HTMLDivElement>) {
      pinch.current = null;
      if (!enabled || !allowZoom || event.touches.length !== 2) return;
      const [first, second] = getImageTouches(event);
      if (!first || !second) return;
      const distance = Math.hypot(first.clientX - second.clientX, first.clientY - second.clientY);
      if (distance < 1) return;
      start.current = null;
      clearTap();
      pinch.current = {
        distance,
        scale: zoomScale,
        point: { x: (first.clientX + second.clientX) / 2, y: (first.clientY + second.clientY) / 2 },
      };
    },
    onTouchMove(event: TouchEvent<HTMLDivElement>) {
      const initial = pinch.current;
      if (!enabled || !allowZoom || !initial || event.touches.length !== 2) return;
      const [first, second] = getImageTouches(event);
      if (!first || !second) return;
      lastTouch.current = performance.now();
      const distance = Math.hypot(first.clientX - second.clientX, first.clientY - second.clientY);
      onPinch(initial.scale * distance / initial.distance, initial.point);
    },
    onTouchEnd() { pinch.current = null; },
    onTouchCancel() { pinch.current = null; },
    onPointerDown(event: PointerEvent<HTMLDivElement>) {
      if (!enabled || event.pointerType !== 'touch') return;
      lastTouch.current = performance.now();
      if (!event.isPrimary) {
        start.current = null;
        clearTap();
        return;
      }
      start.current = { id: event.pointerId, x: event.clientX, y: event.clientY, at: lastTouch.current };
    },
    onPointerCancel() { start.current = null; },
    onPointerUp(event: PointerEvent<HTMLDivElement>) {
      const origin = start.current;
      if (!enabled || !origin || event.pointerType !== 'touch' || origin.id !== event.pointerId) return;
      start.current = null;
      const point = { x: event.clientX, y: event.clientY, at: performance.now() };
      lastTouch.current = point.at;
      const dx = point.x - origin.x;
      const dy = point.y - origin.y;
      const elapsed = point.at - origin.at;
      const swipe = allowSwipe ? getPhotoSwipeDirection(dx, dy, elapsed) : null;
      if (swipe) {
        clearTap();
        onSwipe(swipe);
        return;
      }
      if (Math.hypot(dx, dy) > TAP_MOVEMENT || elapsed > DOUBLE_TAP_INTERVAL) {
        clearTap();
        return;
      }
      const previous = lastTap.current;
      clearTap();
      if (allowZoom && previous && point.at - previous.at <= DOUBLE_TAP_INTERVAL &&
          Math.hypot(point.x - previous.x, point.y - previous.y) <= DOUBLE_TAP_DISTANCE) {
        onZoom(point);
        return;
      }
      if (!allowZoom) {
        onTap();
        return;
      }
      lastTap.current = point;
      scheduleTap();
    },
    onClick(event: MouseEvent<HTMLDivElement>) {
      if (!enabled || event.detail !== 1 || performance.now() - lastTouch.current <= 500) return;
      clearTap();
      if (allowZoom) scheduleTap();
      else onTap();
    },
    onDoubleClick(event: MouseEvent<HTMLDivElement>) {
      if (enabled && allowZoom && performance.now() - lastTouch.current > 500) {
        clearTap();
        onZoom({ x: event.clientX, y: event.clientY });
      }
    },
  };
}
