import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import { getPhotoSwipeDirection } from './file-viewer-geometry.ts';

const source = readFileSync(new URL('./use-photo-viewer-gestures.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;

function setup({ allowSwipe = true, allowZoom = true } = {}) {
  const calls = [];
  const timers = new Map();
  const module = { exports: {} };
  let time = 0;
  let timerId = 0;
  let cleanup;
  vm.runInNewContext(compiled, {
    exports: module.exports,
    require: name => name === 'react'
      ? { useRef: current => ({ current }), useEffect: effect => { cleanup = effect(); } }
      : { getPhotoSwipeDirection },
    performance: { now: () => time },
    window: {
      setTimeout: (callback, delay) => {
        timers.set(++timerId, { callback, at: time + delay });
        return timerId;
      },
      clearTimeout: id => timers.delete(id),
    },
  });
  const gestures = module.exports.usePhotoViewerGestures({
    scope: 'photo', enabled: true, allowSwipe, allowZoom,
    zoomScale: 1.5,
    onSwipe: direction => calls.push(direction),
    onTap: () => calls.push('tap'),
    onZoom: point => calls.push(`zoom ${point.x} ${point.y}`),
    onPinch: (scale, point) => calls.push(`pinch ${scale} ${point.x} ${point.y}`),
  });
  const event = (clientX, clientY, pointerId = 1, isPrimary = true) =>
    ({ clientX, clientY, pointerId, isPrimary, pointerType: 'touch' });
  const advance = ms => {
    time += ms;
    for (const [id, timer] of timers) {
      if (timer.at > time) continue;
      timers.delete(id);
      timer.callback();
    }
  };
  const tap = (x, y) => {
    gestures.onPointerDown(event(x, y));
    advance(45);
    gestures.onPointerUp(event(x, y));
  };
  return { calls, gestures, event, advance, tap, unmount: cleanup };
}

test('double tap zooms once without hiding controls or replaying a synthetic mouse event', () => {
  const h = setup();
  h.tap(100, 120);
  h.advance(100);
  h.tap(104, 125);
  h.gestures.onDoubleClick({ clientX: 104, clientY: 125 });
  h.advance(400);
  assert.deepEqual(h.calls, ['zoom 104 125']);
});

test('a single tap toggles controls unless the viewer closes before its timeout', () => {
  const h = setup();
  h.tap(100, 120);
  assert.deepEqual(h.calls, []);
  h.advance(300);
  assert.deepEqual(h.calls, ['tap']);
  h.tap(100, 120);
  h.unmount();
  h.advance(300);
  assert.deepEqual(h.calls, ['tap']);
});

test('horizontal touch moves the album in fit mode and never changes the frame at 1:1', () => {
  for (const allowSwipe of [true, false]) {
    const h = setup({ allowSwipe });
    h.gestures.onPointerDown(h.event(180, 130));
    h.advance(180);
    h.gestures.onPointerUp(h.event(80, 145));
    assert.deepEqual(h.calls, allowSwipe ? [1] : []);
  }
});

test('a second finger cancels the in-progress tap or swipe', () => {
  const h = setup();
  h.gestures.onPointerDown(h.event(180, 130));
  h.gestures.onPointerDown(h.event(80, 130, 2, false));
  h.advance(180);
  h.gestures.onPointerUp(h.event(80, 130));
  h.advance(300);
  assert.deepEqual(h.calls, []);
});

test('a pinch scales relative to the starting image and does not become a swipe or tap', () => {
  const touches = (left, right) => ({
    currentTarget: { contains: () => true },
    touches: [{ clientX: left, clientY: 100 }, { clientX: right, clientY: 100 }],
  });
  for (const allowZoom of [true, false]) {
    const h = setup({ allowZoom });
    h.gestures.onPointerDown(h.event(100, 100));
    h.gestures.onPointerDown(h.event(160, 100, 2, false));
    h.gestures.onTouchStart(touches(100, 160));
    h.gestures.onTouchMove(touches(70, 190));
    h.gestures.onTouchMove(touches(110, 150));
    h.gestures.onTouchEnd();
    h.gestures.onTouchMove(touches(70, 190));
    h.gestures.onPointerUp(h.event(20, 100));
    h.advance(400);
    assert.deepEqual(h.calls, allowZoom ? ['pinch 3 130 100', 'pinch 1 130 100'] : []);
  }
});


test('mouse double-click cancels the single-click toggle and anchors the zoom once', () => {
  const h = setup();
  h.gestures.onClick({ detail: 1 });
  h.advance(160);
  h.gestures.onClick({ detail: 2 });
  h.gestures.onDoubleClick({ clientX: 120, clientY: 210 });
  h.advance(400);
  assert.deepEqual(h.calls, ['zoom 120 210']);
});
