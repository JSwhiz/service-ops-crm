import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const source = readFileSync(new URL('./chat-display.ts', import.meta.url), 'utf8');
const context = vm.createContext({ exports: {} });
vm.runInContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, context);
const { chatDayLabel, chatDayKey, chatTime, chatListDate, chatExcerpt, chatSystemText } = context.exports;
test('day labels cross month and year boundaries without changing timestamps', () => {
  const now = new Date('2026-01-01T12:00:00');
  assert.equal(chatDayLabel('2026-01-01T01:00:00', now), 'Сегодня');
  assert.equal(chatDayLabel('2025-12-31T23:00:00', now), 'Вчера');
  assert.match(chatDayLabel('2025-12-29T10:00:00', now), /2025/);
  assert.notEqual(chatDayKey('2026-01-01T00:00:00'), chatDayKey('2026-01-02T00:00:00'));
});
test('time is HH:mm; old room previews retain their year; empty room has no fabricated activity', () => {
  assert.equal(chatTime('2026-11-19T09:05:00'), '09:05');
  assert.equal(chatListDate(null), '');
  assert.match(chatListDate('2025-11-01T12:00:00', new Date('2026-11-19T12:00:00')), /2025/);
});
test('a distant match stays inside the excerpt instead of disappearing under the line clamp', () => {
  const excerpt = chatExcerpt('Начало '.repeat(40) + 'нужное слово' + ' конец'.repeat(40), 'НУЖНОЕ');
  assert.ok(excerpt.includes('нужное слово'));
  assert.ok(excerpt.startsWith('…'));
  assert.ok(excerpt.endsWith('…'));
  assert.ok(excerpt.length < 150);
});

test('system text only hides a duplicated validated route, retaining other content and unrecognised links', () => {
  assert.equal(chatSystemText('Отчёт готов\n/objects/known\nФото: 2', '/objects/known'), 'Отчёт готов\nФото: 2');
  assert.equal(chatSystemText('Отчёт\n/objects/unknown', null), 'Отчёт\n/objects/unknown');
});
