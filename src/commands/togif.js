'use strict';
// Perintah .togif — ubah video atau stiker animasi menjadi GIF WhatsApp.
// Cara pakai: balas video/stiker animasi dengan .togif, atau kirim video
// dengan caption .togif, atau .togif <link video>.
//
// PENTING: GIF WhatsApp itu sebenarnya video MP4 (H.264) dengan
// gifPlayback:true — BUKAN file GIF mentah. Mengirim GIF mentah sebagai
// `video` membuat WhatsApp gagal memutarnya ("Video ini tidak tersedia
// karena ada masalah dengan file video." — bug 2026-11-11). Jadi helper
// videoToMp4 selalu menghasilkan MP4 valid sebelum dikirim.
const config = require('../../config');
const { downloadMediaMessage } = require('@whiskeysockets/baileys');
const { videoToMp4 } = require('../utils/gifHelper');
const { sendInteractiveButtons } = require('../utils/buttonHelper');

const MAX_BYTES = 50 * 1024 * 1024; // 50 MB

function unwrap(msg) {
  if (!msg) return null;
  let m = msg;
  if (m.ephemeralMessage?.message) m = m.ephemeralMessage.message;
  if (m.viewOnceMessage?.message) m = m.viewOnceMessage.message;
  if (m.viewOnceMessageV2?.message) m = m.viewOnceMessageV2.message;
  if (m.documentWithCaptionMessage?.message) m = m.documentWithCaptionMessage.message;
  return m;
}

// Unduh video dari URL (maks 50 MB, hanya video/webp/gif)
async function downloadUrl(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 10) ClarynBot/1.0' },
    signal: AbortSignal.timeout(30000),
    redirect: 'follow',
  });
  if (!res.ok) throw new Error(`Gagal unduh link (HTTP ${res.status}).`);
  const type = String(res.headers.get('content-type') || '').toLowerCase();
  const len = Number(res.headers.get('content-length') || 0);
  if (len > MAX_BYTES) throw new Error('File di link terlalu besar (maks 50 MB).');
  if (type && !type.startsWith('video/') && !type.includes('webp') && !type.includes('gif')) {
    throw new Error('Link itu bukan video/GIF (tipe: ' + type + ').');
  }
  const ab = await res.arrayBuffer();
  const buf = Buffer.from(ab);
  if (buf.length > MAX_BYTES) throw new Error('File di link terlalu besar (maks 50 MB).');
  if (!buf.length) throw new Error('File di link kosong.');
  return buf;
}

module.exports = {
  name: 'togif',
  aliases: ['gif', 'kegif', 'gifkan'],
  description: 'Mengubah video atau stiker animasi menjadi GIF WhatsApp',
  execute: async ({ sock, from, m, text, quoted }) => {
    try {
      const realMsg = unwrap(m.message);
      const quotedMsg = quoted ? unwrap(quoted.message) : null;

      // 1. Cari sumber video / stiker animasi (pesan ini atau yang di-quote)
      const pick = (msgObj, key) => {
        if (!msgObj) return null;
        if (msgObj.videoMessage) {
          return { key, message: msgObj, kind: 'video' };
        }
        if (msgObj.stickerMessage && msgObj.stickerMessage.isAnimated) {
          return { key, message: msgObj, kind: 'stiker animasi' };
        }
        if (msgObj.documentMessage && (msgObj.documentMessage.mimetype || '').startsWith('video/')) {
          return { key, message: msgObj, kind: 'video' };
        }
        return null;
      };

      let found = pick(realMsg, m.key);
      if (!found && quotedMsg) {
        found = pick(quotedMsg, {
          remoteJid: m.key.remoteJid,
          id: quoted.stanzaId,
          participant: quoted.rawSender,
        });
      }

      // 2. Unduh sumbernya
      let buffer = null;
      let source = '';
      if (found) {
        buffer = await downloadMediaMessage(
          found,
          'buffer',
          {},
          { reuploadRequest: sock?.updateMediaMessage }
        );
        source = found.kind;
      } else {
        const url = String(text || '').trim().split(/\s+/)[0] || '';
        if (/^https?:\/\//i.test(url)) {
          buffer = await downloadUrl(url);
          source = 'link';
        }
      }

      // 3. Kalau tidak ada sumber, tampilkan cara pakai
      if (!buffer || !buffer.length) {
        const helpText = `
╔════════════════════════════════════╗
   ✧ ✦  Ｖ Ｉ Ｄ Ｅ Ｏ  ➜  Ｇ Ｉ Ｆ  ✦ ✧
╚════════════════════════════════════╝

⚠️ *Format belum sesuai, kak!*

╭─「 💡 ＣＡＲＡ  ＰＡＫＡＩ 」
│ ⭔ *Balas Video:*
│   Balas video dengan teks *${config.prefix}togif*
│
│ ⭔ *Kirim Video Langsung:*
│   Kirim video dengan caption *${config.prefix}togif*
│
│ ⭔ *Dari Stiker Animasi:*
│   Balas stiker bergerak dengan *${config.prefix}togif*
│
│ ⭔ *Dari Link:*
│   *${config.prefix}togif <link video>*
╰───────────────────────────
• GIF diambil dari 10 detik pertama, maks 480px.
• Video sumber maks 50 MB.

${config.footer}
`.trim();
        const helpButtons = [
          { name: 'quick_reply', buttonParamsJson: { display_text: '🌸 Menu Utama', id: `${config.prefix}menu` } },
          { name: 'quick_reply', buttonParamsJson: { display_text: '🖼️ Buat Stiker', id: `${config.prefix}stiker` } },
        ];
        try {
          return await sendInteractiveButtons(sock, from, {
            title: '🎞️ VIDEO KE GIF',
            text: helpText,
            buttons: helpButtons,
            quoted: m,
          });
        } catch {
          return await sock.sendMessage(from, { text: helpText }, { quoted: m });
        }
      }

      if (buffer.length > MAX_BYTES) {
        throw new Error('File terlalu besar (maks 50 MB).');
      }

      try {
        await sock.sendPresenceUpdate('composing', from);
      } catch (e) {}

      // 4. Konversi ke MP4 gaya GIF (10 detik pertama, maks 480px).
      // videoToMp4 SELALU menghasilkan MP4 H.264 valid — jangan kirim GIF
      // mentah sebagai video, WhatsApp tidak bisa memutarnya.
      const mp4Buffer = await videoToMp4(buffer);

      // 5. Kirim sebagai GIF WhatsApp (video MP4 + gifPlayback).
      await sock.sendMessage(
        from,
        { video: mp4Buffer, gifPlayback: true, mimetype: 'video/mp4' },
        { quoted: m }
      );
    } catch (err) {
      console.error('Error togif command:', err);
      const errMsg = `
⚠️ *Aduh, maaf kak!*
Gagal membuat GIF:
_${err.message || 'Terjadi kesalahan saat memproses video'}_
`.trim();
      await sock.sendMessage(from, { text: errMsg }, { quoted: m });
    }
  },
};
