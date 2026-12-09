import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyReactionTap } from './chat-reaction-gesture.ts';

const earlierTap = { id: 'one', x: 20, y: 30, at: 100 };
const start = { ...earlierTap, at: 250 };
const end = { ...start, x: 22, at: 290 };

test('a quick double tap must be on the same message and close to the first tap', () => {
  assert.equal(classifyReactionTap(start, end, earlierTap), 'double');
  assert.equal(classifyReactionTap(start, end, { ...earlierTap, id: 'two' }), 'first');
  assert.equal(classifyReactionTap(start, end, { ...earlierTap, x: 90 }), 'first');
  assert.equal(classifyReactionTap(start, { ...end, at: 430 }, earlierTap), 'first');
});

test('a long press, scroll or end on another message does not count as a reaction tap', () => {
  assert.equal(classifyReactionTap(start, { ...end, at: 520 }, earlierTap), 'ignore');
  assert.equal(classifyReactionTap(start, { ...end, y: 85 }, earlierTap), 'ignore');
  assert.equal(classifyReactionTap(start, { ...end, id: 'two' }, earlierTap), 'ignore');
});
