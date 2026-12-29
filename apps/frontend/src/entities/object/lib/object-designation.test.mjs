import assert from 'node:assert/strict';
import test from 'node:test';
import { objectDesignation } from './object-designation.ts';

test('object designation hides only an empty or identical second label', () => {
  assert.equal(objectDesignation({ name: 'ТЦ', internalName: ' ТЦ ' }), null);
  assert.equal(objectDesignation({ name: 'ТЦ', internalName: '  ' }), null);
  assert.equal(objectDesignation({ name: 'ТЦ', internalName: 'ТЦ-02' }), 'ТЦ-02');
  assert.equal(objectDesignation({ name: 'ТЦ', internalName: 'тц' }), 'тц');
});
