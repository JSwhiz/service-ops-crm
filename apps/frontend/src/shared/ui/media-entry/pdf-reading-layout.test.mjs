import assert from 'node:assert/strict';
import test from 'node:test';
import { getPdfCanvasScale, getPdfPageAt, getPdfPageWidth, getPdfReadingLayout } from './pdf-reading-layout.ts';

test('an Office derivative uses the layout of its original format', () => {
  assert.equal(getPdfReadingLayout('application/vnd.openxmlformats-officedocument.presentationml.presentation'), 'slides');
  assert.equal(getPdfReadingLayout('application/vnd.openxmlformats-officedocument.wordprocessingml.document'), 'word');
  assert.equal(getPdfReadingLayout('application/pdf'), 'pdf');
});

test('a slide fits the full width and height at 320px and on a low desktop viewport', () => {
  const wide = 16 / 9;
  assert.equal(getPdfPageWidth('slides', 304, 500, wide, 100), 280);
  assert.equal(getPdfPageWidth('slides', 1000, 330, wide, 100), 544);
  assert.equal(getPdfPageWidth('pdf', 1000, 724, 0.7, 100), 489);
  assert.equal(getPdfPageWidth('pdf', 320, 724, 0.3, 100), 296);
  assert.equal(getPdfPageWidth('word', 1600, 880, 0.7, 100), 800);
});

test('a 10000-page document locates an active page with bounded lookups', () => {
  let lookups = 0;
  const current = getPdfPageAt(10_000, 7830 * 522 + 45, i => { lookups++; return i * 522; });
  assert.equal(current, 7831);
  assert.ok(lookups <= 15);
  const scale = getPdfCanvasScale(5600, 12000, 2);
  assert.ok((5600 * scale) * (12000 * scale) <= 16_000_001);
});
