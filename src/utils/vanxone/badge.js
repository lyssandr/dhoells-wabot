// lib/badge.js — pengaturan Badge Realtime (port dari vanXone V5).
// Stiker badge disimpan base64 di src/database/badge.json.
'use strict'
module.exports = require('./jstore').open('badge', { enabled: false, buffer: '', isAnimated: false, updatedAt: 0 })
