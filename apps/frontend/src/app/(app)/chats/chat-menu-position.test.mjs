import assert from 'node:assert/strict';
import test from 'node:test';
import { getMessageMenuPosition } from './chat-menu-position.ts';

const viewport = { left: 15, top: 20, right: 335, bottom: 740 };
const points = [{ x: 16, y: 21 }, { x: 334, y: 21 }, { x: 16, y: 739 }, { x: 334, y: 739 }];

test('message menu fits at all four corners, including a nonzero visual viewport offset', () => {
  for (const point of points) {
    const position = getMessageMenuPosition({
      anchor: { left: point.x, top: point.y, right: point.x + 1, bottom: point.y + 1 },
      viewport, menuWidth: 224, menuHeight: 220, point, incoming: true, compact: false,
    });
    assert.ok(position.left >= viewport.left + 12);
    assert.ok(position.left + position.width <= viewport.right - 12);
    assert.ok(position.top >= viewport.top + 12);
    assert.ok(position.top + 220 <= viewport.bottom - 12);
  }
});

test('a touch menu prefers the space near the bubble and only falls back when it cannot fit', () => {
  const options = { viewport, menuWidth: 256, menuHeight: 268, incoming: false, compact: true };
  const above = getMessageMenuPosition({ ...options, anchor: { left: 55, top: 600, right: 319, bottom: 712 } });
  assert.equal(above.sheet, false);
  assert.ok(above.top + 268 < 600);
  const sheet = getMessageMenuPosition({ ...options, anchor: { left: 55, top: 200, right: 319, bottom: 540 } });
  assert.equal(sheet.sheet, true);
  assert.equal(sheet.top + 268, viewport.bottom - 12);
});
