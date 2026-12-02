'use strict';
// Helper murni untuk jeda reconnect bot.
// Dipisah dari index.js supaya matematikanya bisa di-unit-test
// tanpa socket WhatsApp.
const RECONNECT_BASE_MS = 3000;
const RECONNECT_MAX_MS = 60 * 1000;

// Jeda reconnect ke-n (mulai dari 1): 3 detik, 6 detik, 12 detik,
// 24 detik, 48 detik, lalu mentok di 60 detik.
function nextReconnectDelay(attempt) {
  const n = Math.max(1, Math.floor(Number(attempt) || 1));
  return Math.min(RECONNECT_BASE_MS * 2 ** (n - 1), RECONNECT_MAX_MS);
}

module.exports = { RECONNECT_BASE_MS, RECONNECT_MAX_MS, nextReconnectDelay };
