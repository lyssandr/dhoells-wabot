'use strict';
// Unit test: matematika jeda reconnect, tanpa socket WhatsApp.
const test = require('node:test');
const assert = require('node:assert/strict');
const { RECONNECT_BASE_MS, RECONNECT_MAX_MS, nextReconnectDelay } = require('../src/utils/reconnect');

test('nextReconnectDelay naik eksponensial dari 3 detik', () => {
  assert.equal(nextReconnectDelay(1), 3000);
  assert.equal(nextReconnectDelay(2), 6000);
  assert.equal(nextReconnectDelay(3), 12000);
  assert.equal(nextReconnectDelay(4), 24000);
  assert.equal(nextReconnectDelay(5), 48000);
});

test('nextReconnectDelay mentok di 60 detik', () => {
  assert.equal(nextReconnectDelay(6), 60000);
  assert.equal(nextReconnectDelay(10), 60000);
  assert.equal(nextReconnectDelay(100), 60000);
});

test('nextReconnectDelay tahan input aneh', () => {
  assert.equal(nextReconnectDelay(0), 3000);
  assert.equal(nextReconnectDelay(-3), 3000);
  assert.equal(nextReconnectDelay(undefined), 3000);
});

test('konstanta sesuai janji', () => {
  assert.equal(RECONNECT_BASE_MS, 3000);
  assert.equal(RECONNECT_MAX_MS, 60000);
});
