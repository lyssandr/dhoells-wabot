'use strict';
// Perintah .jernih / .smooth — jernihkan dan haluskan video di VPS (ffmpeg).
// Cara pakai: balas video dengan .jernih, atau kirim video dengan caption
// .jernih. Mode smooth: .jernih smooth, atau langsung .smooth.
// - .jernih: denoise + sharpen + warna + upscale 720p (maks 30 detik).
// - .smooth: .jernih + interpolasi gerak ke 60fps (maks 15 detik, lebih lama).
// Prosesnya menit-an, jadi bot kirim pesan "lagi diproses" dulu, lalu kirim
// hasil saat selesai. Maks 2 video diproses bersamaan (VPS 2 CPU).
const config = require('../../config');
const { downloadMediaMessage } = require('@whiskeysockets/baileys');
const { enhanceVideo, LIMITS } = require('../utils/videoEnhance');
const { sendInteractiveButtons } = require('../utils/buttonHelper');

const MAX_BYTES = 50 * 1024 * 1024; // 50 MB
const MAX_JOBS = 2;
let activeJobs = 0;

function unwrap(msg) {
  if (!msg) return null;
  let m = msg;
  if (m.ephemeralMessage?.message) m = m.ephemeralMessage.message;
  if (m.viewOnceMessage?.message) m = m.viewOnceMessage.message;
  if (m.viewOnceMessageV2?.message) m = m.viewOnceMessageV2.message;
  if (m.documentWithCaptionMessage?.message) m = m.documentWithCaptionMessage.message;
  return m;
}

// Unduh video dari URL (maks 50 MB, hanya video)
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
  if (type && !type.startsWith('video/')) {
    throw new Error('Link itu bukan video (tipe: ' + type + ').');
  }
  const ab = await res.arrayBuffer();
  const buf = Buffer.from(ab);
  if (buf.length > MAX_BYTES) throw new Error('File di link terlalu besar (maks 50 MB).');
  if (!buf.length) throw new Error('File di link kosong.');
  return buf;
}

module.exports = {
  name: 'jernih',
  aliases: ['jernihkan', 'hd', 'enhance', 'smooth'],
  description: 'Menjernihkan dan menghaluskan video (denoise, sharpen, 720p, 60fps)',
  execute: async ({ sock, from, m, text, quoted }) => {
    try {
      const realMsg = unwrap(m.message);
      const quotedMsg = quoted ? unwrap(quoted.message) : null;
      const used = String(m.commandUsed || 'jernih').toLowerCase();
      const arg = String(text || '').trim().toLowerCase().split(/\s+/)[0] || '';
      const mode = (used === 'smooth' || arg === 'smooth' || arg === 'halus' || arg === '60fps')
        ? 'smooth' : 'jernih';

      // 1. Cari sumber video (pesan ini atau yang di-quote)
      const pick = (msgObj, key) => {
        if (!msgObj) return null;
        if (msgObj.videoMessage) {
          return { key, message: msgObj, kind: 'video' };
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
   ✧ ✦  Ｖ Ｉ Ｄ Ｅ Ｏ  ➜  Ｊ Ｅ Ｒ Ｎ Ｉ Ｈ  ✦ ✧
╚════════════════════════════════════╝

⚠️ *Format belum sesuai, kak!*

╭─「 💡 ＣＡＲＡ  ＰＡＫＡＩ 」
│ ⭔ *Jernihkan Video:*
│   Balas video dengan teks *${config.prefix}jernih*
│   atau kirim video dengan caption *${config.prefix}jernih*
│
│ ⭔ *Jernih + Halus 60fps:*
│   *${config.prefix}jernih smooth* atau langsung *${config.prefix}smooth*
│
│ ⭔ *Dari Link:*
│   *${config.prefix}jernih <link video>*
╰───────────────────────────
• Denoise + sharpen + warna + upscale 720p.
• Mode smooth tambah interpolasi gerak ke 60fps.
• Video sumber maks 50 MB.
• Durasi maks ${LIMITS.jernih.maxSec} detik (jernih) / ${LIMITS.smooth.maxSec} detik (smooth).
• Proses 1–3 menit, mohon ditunggu ya.

${config.footer}
`.trim();
        const helpButtons = [
          { name: 'quick_reply', buttonParamsJson: { display_text: '🌸 Menu Utama', id: `${config.prefix}menu` } },
          { name: 'quick_reply', buttonParamsJson: { display_text: '🎞️ Video ke GIF', id: `${config.prefix}togif` } },
        ];
        try {
          return await sendInteractiveButtons(sock, from, {
            title: '🎬 VIDEO JERNIH',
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

      // 4. Batasi pekerjaan bersamaan (VPS 2 CPU — jangan sampai ngos-ngosan)
      if (activeJobs >= MAX_JOBS) {
        return await sock.sendMessage(from, {
          text: `⏳ Bot lagi memproses ${MAX_JOBS} video lain, kak. Tunggu sebentar lalu coba lagi ya.`,
        }, { quoted: m });
      }

      try {
        await sock.sendPresenceUpdate('composing', from);
      } catch (e) {}

      const waitText = mode === 'smooth'
        ? `⏳ Lagi dijernihkan + dihaluskan ke 60fps, kak...\nProsesnya agak lama (1–3 menit), mohon ditunggu ya. ✨`
        : `⏳ Lagi dijernihkan, kak...\nDenoise + sharpen + upscale 720p, tunggu sebentar ya. ✨`;
      await sock.sendMessage(from, { text: waitText }, { quoted: m });

      // 5. Proses (menit-an) lalu kirim hasil
      activeJobs++;
      try {
        const out = await enhanceVideo(buffer, { mode });
        const caption = mode === 'smooth'
          ? `✨ Video sudah jernih + halus ${out.fps}fps — ${out.width}x${out.height}, ${out.duration} dtk`
          : `✨ Video sudah jernih — ${out.width}x${out.height}, ${out.duration} dtk`;
        await sock.sendMessage(
          from,
          { video: out.buffer, mimetype: 'video/mp4', caption },
          { quoted: m }
        );
      } finally {
        activeJobs = Math.max(0, activeJobs - 1);
      }
    } catch (err) {
      console.error('Error jernih command:', err);
      const errMsg = `
⚠️ *Aduh, maaf kak!*
Gagal menjernihkan video:
_${err.message || 'Terjadi kesalahan saat memproses video'}_
`.trim();
      await sock.sendMessage(from, { text: errMsg }, { quoted: m });
    }
  },
};
