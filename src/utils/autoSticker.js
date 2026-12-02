'use strict';
// Hook pasif: Auto-Stiker — ubah foto/video jadi stiker otomatis di chat
// yang diaktifkan owner via .autostiker on. Dipanggil dari messageHandler
// setelah identitas sender teresolusi; selalu return false (tidak pernah
// menghentikan pemrosesan pesan). Polanya sama seperti badgeHook.
const fs = require('fs');
const path = require('path');
const { downloadMediaMessage } = require('@whiskeysockets/baileys');
const { imageToSticker, videoToSticker } = require('./stickerHelper');

const DB_PATH = path.join(__dirname, '..', 'database', 'autostiker.json');
const SKIP_TYPES = new Set([
  'reactionMessage',
  'protocolMessage',
  'pollUpdateMessage',
  'senderKeyDistributionMessage',
  'stickerMessage',
]);

function loadState() {
  try {
    return JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
  } catch (e) {
    return {};
  }
}

function saveState(state) {
  try {
    fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
    fs.writeFileSync(DB_PATH, JSON.stringify(state, null, 2));
  } catch (e) {}
}

function isAutoStickerOn(chatJid) {
  if (!chatJid) return false;
  return !!loadState()[chatJid];
}

function setAutoSticker(chatJid, on) {
  if (!chatJid) return;
  const state = loadState();
  if (on) state[chatJid] = true;
  else delete state[chatJid];
  saveState(state);
}

function unwrap(msg) {
  if (!msg) return null;
  let m = msg;
  if (m.ephemeralMessage?.message) m = m.ephemeralMessage.message;
  if (m.viewOnceMessage?.message) m = m.viewOnceMessage.message;
  if (m.viewOnceMessageV2?.message) m = m.viewOnceMessageV2.message;
  if (m.documentWithCaptionMessage?.message) m = m.documentWithCaptionMessage.message;
  return m;
}

async function passive({ sock, msg, from, body, prefix }) {
  try {
    if (!isAutoStickerOn(from)) return false;
    if (!msg?.message || msg.key?.fromMe || !msg.key?.id) return false;
    if (!from || from === 'status@broadcast' || from.endsWith('@broadcast')) return false;
    if (SKIP_TYPES.has(Object.keys(msg.message)[0])) return false;
    // Perintah (mis. .stiker) biar ditangani command-nya sendiri.
    if (body && prefix && body.startsWith(prefix)) return false;

    const realMsg = unwrap(msg.message);
    if (!realMsg) return false;

    let isVideo = false;
    let mediaMessage = null;
    if (realMsg.imageMessage) {
      mediaMessage = { key: msg.key, message: realMsg };
    } else if (realMsg.videoMessage) {
      mediaMessage = { key: msg.key, message: realMsg };
      isVideo = true;
    } else if (realMsg.documentMessage && (realMsg.documentMessage.mimetype || '').startsWith('image/')) {
      mediaMessage = { key: msg.key, message: realMsg };
    }
    if (!mediaMessage) return false;

    // Batas: video di atas 30 detik di-skip diam-diam.
    if (isVideo && realMsg.videoMessage && realMsg.videoMessage.seconds && realMsg.videoMessage.seconds > 30) return false;

    const buffer = await downloadMediaMessage(
      mediaMessage,
      'buffer',
      {},
      { reuploadRequest: sock?.updateMediaMessage }
    );
    if (!buffer || !buffer.length) return false;
    if (!isVideo && buffer.length > 10 * 1024 * 1024) return false;
    if (isVideo && buffer.length > 50 * 1024 * 1024) return false;

    const sticker = isVideo
      ? await videoToSticker(buffer, {})
      : await imageToSticker(buffer, {});
    await sock.sendMessage(from, { sticker }, { quoted: msg });
  } catch (err) {
    console.log('[AUTOSTIKER] hook:', err.message);
  }
  return false;
}

module.exports = { passive, isAutoStickerOn, setAutoSticker };
