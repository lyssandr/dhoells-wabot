'use strict';
// Perintah .autostiker — aktif/matikan mode auto-stiker di chat ini.
// Kalau aktif, tiap foto/video yang masuk langsung diubah jadi stiker
// otomatis oleh hook src/utils/autoSticker.js (tanpa perlu ketik perintah).
// Khusus owner. Status disimpan per-chat di src/database/autostiker.json.
const config = require('../../config');
const { isAutoStickerOn, setAutoSticker } = require('../utils/autoSticker');

module.exports = {
  name: 'autostiker',
  aliases: ['autosticker', 'autostiker'],
  description: 'Otomatis ubah foto/video jadi stiker di chat ini (owner only)',
  execute: async ({ sock, from, m, text, isOwner, isGroup, groupName }) => {
    if (!isOwner) {
      return await sock.sendMessage(
        from,
        { text: '⚠️ *Auto-Stiker khusus owner ya, kak.*' },
        { quoted: m }
      );
    }

    const arg = String(text || '').trim().toLowerCase();
    const where = isGroup ? `grup *${groupName || 'ini'}*` : 'chat pribadi ini';

    if (arg === 'on' || arg === 'aktif' || arg === '1' || arg === 'enable') {
      setAutoSticker(from, true);
      return await sock.sendMessage(
        from,
        {
          text: `✅ *AUTO-STIKER AKTIF* di ${where}.\n\nMulai sekarang, tiap foto/video yang masuk langsung aku ubah jadi stiker otomatis — nggak perlu ketik perintah lagi.\n\nMatikan dengan *${config.prefix}autostiker off*.${isGroup ? '\n\n⚠️ Di grup, foto/video dari *semua member* akan diubah jadi stiker.' : ''}`,
        },
        { quoted: m }
      );
    }

    if (arg === 'off' || arg === 'mati' || arg === '0' || arg === 'disable') {
      setAutoSticker(from, false);
      return await sock.sendMessage(
        from,
        { text: `✅ *AUTO-STIKER MATI* di ${where}.` },
        { quoted: m }
      );
    }

    const on = isAutoStickerOn(from);
    return await sock.sendMessage(
      from,
      {
        text: `🎨 *AUTO-STIKER*\n\nStatus di ${where}: *${on ? 'AKTIF ✅' : 'MATI ❌'}*\n\n• *${config.prefix}autostiker on* — aktifkan\n• *${config.prefix}autostiker off* — matikan\n\nKalau aktif, tiap foto/video yang masuk langsung jadi stiker. Video maks 30 detik, foto maks 10 MB.`,
      },
      { quoted: m }
    );
  },
};
