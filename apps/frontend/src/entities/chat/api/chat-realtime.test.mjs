import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const compiled = ts.transpileModule(readFileSync(new URL('./chat-realtime.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

class ApiError extends Error {
  constructor(statusCode) { super(); this.statusCode = statusCode; }
}

function harness(getMe) {
  const sockets = [], timers = [], events = [], exports = {};
  let generation = 1;
  runInNewContext(compiled, {
    exports,
    require: () => ({ getMe, getAccessSessionGeneration: () => generation, ApiError, buildChatRealtimeUrl: () => 'ws://localhost' }),
    WebSocket: class {
      constructor() { sockets.push(this); }
      close() { this.onclose(); }
    },
    window: {
      setTimeout(run, delay) { const timer = { run, delay }; timers.push(timer); return timer; },
      clearTimeout(timer) { if (timer) timer.cancelled = true; },
    },
  });
  return { sockets, timers, events, invalidate: () => generation++, listen: () => exports.subscribeChatRealtime('one', event => events.push(event)) };
}

test('simultaneous chat and bell retries share one identity check and resume delivery', async () => {
  let calls = 0;
  const h = harness(async () => { calls++; return { id: 'one', isActive: true }; });
  const a = h.listen(), b = h.listen();
  h.sockets.forEach(s => s.close());
  await Promise.all(h.timers.map(t => t.run()));
  assert.equal(calls, 1);
  assert.equal(h.sockets.length, 4);
  h.sockets[0].onmessage('old');
  h.sockets[2].onmessage('new');
  assert.deepEqual(h.events, ['new']);
  a(); b();
  assert.equal(h.timers.length, 2);
});

test('authorization failure, inactive account, changed session and unmount stop retries', async () => {
  for (const outcome of [401, 403, 'inactive', 'other', 'changed', 'unmount']) {
    const h = harness(async () => {
      if (typeof outcome === 'number') throw new ApiError(outcome);
      if (outcome === 'changed') h.invalidate();
      if (outcome === 'unmount') dispose();
      return { id: outcome === 'other' ? 'two' : 'one', isActive: outcome !== 'inactive' };
    });
    const dispose = h.listen();
    h.sockets[0].close();
    await h.timers[0].run();
    assert.equal(h.sockets.length, 1);
    assert.equal(h.timers.length, 1);
  }
});

test('transient errors back off to one minute and disposal cancels the timer', async () => {
  const h = harness(async () => { throw new ApiError(503); });
  const dispose = h.listen();
  h.sockets[0].close();
  for (let i = 0; i < 6; i++) await h.timers[i].run();
  assert.deepEqual(h.timers.map(t => t.delay), [3000, 6000, 12000, 24000, 48000, 60000, 60000]);
  dispose();
  assert.equal(h.timers.at(-1).cancelled, true);
});
