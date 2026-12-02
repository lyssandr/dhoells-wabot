'use strict';
// Perintah .stikergerak — ubah video/GIF/stiker animasi menjadi stiker
// BERGERAK WhatsApp (WebP animasi 512x512, <=500 KB, loop).
// Cara pakai: balas video/GIF dengan .stikergerak, atau kirim video dengan
// caption .stikergerak, atau .stikergerak <link video/GIF>.
// Beda dengan .stiker: command ini KHUSUS bergerak — hasilnya selalu
// divalidasi WebP animasi dan dipangkas sampai <= 500 KB (batas WA),
// dengan tangga kualitas otomatis kalau videonya ramai.
// Kustom nama pack: .stikergerak NamaPack | NamaAuthor
const config = require('../../config');
const { downloadMediaMessage } = require('@whiskeysockets/baileys');
const { videoToAnimatedSticker } = require('../utils/animatedSticker');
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

// Unduh video/GIF/WebP dari URL (maks 50 MB)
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
  const okType = type.startsWith('video/') || type.includes('gif') || type.includes('webp');
  if (type && !okType) throw new Error('Link itu bukan video/GIF (tipe: ' + type + ').');
  const buf = Buffer.from(await res.arrayBuffer());
  if (!buf.length) throw new Error('File di link kosong.');
  if (buf.length > MAX_BYTES) throw new Error('File di link terlalu besar (maks 50 MB).');
  return buf;
}

module.exports = {
  name: 'stikergerak',
  aliases: ['animstiker', 'stikeranimasi', 'sgerak', 'gerak'],
  description: 'Mengubah video/GIF/stiker animasi menjadi stiker bergerak WhatsApp',
  execute: async ({ sock, from, m, text, senderName, quoted }) => {
    try {
      const realMsg = unwrap(m.message);
      const quotedMsg = quoted ? unwrap(quoted.message) : null;

      // 1. Cari sumber video / GIF / stiker animasi (pesan ini atau yang di-quote)
      const pick = (msgObj, key) => {
        if (!msgObj) return null;
        if (msgObj.videoMessage) {
          return { key, message: msgObj, kind: 'video' };
        }
        if (msgObj.stickerMessage && msgObj.stickerMessage.isAnimated) {
          return { key, message: msgObj, kind: 'stiker animasi' };
        }
        if (msgObj.documentMessage) {
          const mt = String(msgObj.documentMessage.mimetype || '');
          if (mt.startsWith('video/') || mt.includes('gif') || mt.includes('webp')) {
            return { key, message: msgObj, kind: 'video' };
          }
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
      if (found) {
        buffer = await downloadMediaMessage(
          found,
          'buffer',
          {},
          { reuploadRequest: sock?.updateMediaMessage }
        );
      } else {
        const url = String(text || '').trim().split(/\s+/)[0] || '';
        if (/^https?:\/\//i.test(url)) {
          buffer = await downloadUrl(url);
        }
      }

      // 3. Kalau tidak ada sumber, tampilkan cara pakai
      if (!buffer || !buffer.length) {
        const helpText = `
╔════════════════════════════════════╗
   ✧ ✦  Ｓ Ｔ Ｉ Ｋ Ｅ Ｒ  Ｂ Ｅ Ｒ Ｇ Ｅ Ｒ Ａ Ｋ  ✦ ✧
╚════════════════════════════════════╝

⚠️ *Format belum sesuai, kak!*

╭─「 💡 ＣＡＲＡ  ＰＡＫＡＩ 」
│ ⭔ *Balas Video/GIF:*
│   Balas video atau GIF dengan teks *${config.prefix}stikergerak*
│
│ ⭔ *Kirim Video Langsung:*
│   Kirim video dengan caption *${config.prefix}stikergerak*
│
│ ⭔ *Dari Stiker Animasi:*
│   Balas stiker bergerak dengan *${config.prefix}stikergerak*
│
│ ⭔ *Dari Link:*
│   *${config.prefix}stikergerak <link video/GIF>*
│
│ ⭔ *Kustom Nama Pack:*
│   *${config.prefix}stikergerak NamaPack | NamaAuthor*
╰───────────────────────────
• Diambil maks 8 detik pertama, hasil stiker <= 500 KB.
• Video sumber maks 50 MB. Gambar diam pakai *${config.prefix}stiker*.

${config.footer}
`.trim();
        const helpButtons = [
          { name: 'quick_reply', buttonParamsJson: { display_text: '🌸 Menu Utama', id: `${config.prefix}menu` } },
          { name: 'quick_reply', buttonParamsJson: { display_text: '🖼️ Buat Stiker', id: `${config.prefix}stiker` } },
        ];
        try {
          return await sendInteractiveButtons(sock, from, {
            title: '🎞️ STIKER BERGERAK CLARYN',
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

      // 4. Parse Custom Packname & Author dari teks
      let packname = `${config.botName || 'CLARYN'} BOT ✨`;
      let author = senderName ? `${senderName}` : (config.ownerName || 'Musa Abdul');
      const packText = String(text || '')
        .trim()
        .split(/\s+/)
        .filter((t) => !/^https?:\/\//i.test(t))
        .join(' ')
        .trim();
      if (packText.includes('|')) {
        const parts = packText.split('|');
        packname = parts[0].trim() || packname;
        author = parts[1].trim() || author;
      } else if (packText.length > 0) {
        packname = packText;
      }

      // 5. Konversi ke stiker bergerak (WebP animasi 512x512, <= 500 KB)
      const stickerBuffer = await videoToAnimatedSticker(buffer, { packname, author });

      // 6. Kirim stiker ke obrolan
      await sock.sendMessage(
        from,
        { sticker: stickerBuffer },
        { quoted: m }
      );
    } catch (err) {
      console.error('Error stikergerak command:', err);
      const errMsg = `
⚠️ *Aduh, maaf kak!*
Gagal membuat stiker bergerak:
_${err.message || 'Terjadi kesalahan saat memproses video'}_
`.trim();
      await sock.sendMessage(from, { text: errMsg }, { quoted: m });
    }
  },
};
