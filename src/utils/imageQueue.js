'use strict';
// Helper antrean generate/edit foto (.gambar / .edit).
// Menulis request JSON ke src/database/image-requests/ dan (untuk edit)
// menyimpan gambar input di folder yang sama.
// Dipakai oleh src/commands/gambar.js dan src/commands/edit.js.
// Worker terjadwal (cron gambar-queue-worker) yang memproses antrean:
// generate pakai media.generate_image, edit pakai gambar input + instruksi.
const fs = require('fs');
const path = require('path');
const { downloadMediaMessage } = require('@whiskeysockets/baileys');

const REQ_DIR = path.join(__dirname, '..', 'database', 'image-requests');
const MAX_PROMPT = 500;
const MAX_PENDING_PER_CHAT = 3;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB

function ensureDir() {
  try { fs.mkdirSync(REQ_DIR, { recursive: true }); } catch (e) {}
}

// Unwrap pesan (ephemeral / viewOnce / documentWithCaption)
function unwrap(msg) {
  if (!msg) return null;
  let m = msg;
  if (m.ephemeralMessage?.message) m = m.ephemeralMessage.message;
  if (m.viewOnceMessage?.message) m = m.viewOnceMessage.message;
  if (m.viewOnceMessageV2?.message) m = m.viewOnceMessageV2.message;
  if (m.documentWithCaptionMessage?.message) m = m.documentWithCaptionMessage.message;
  return m;
}

// Deteksi gambar di pesan sendiri (foto + caption) atau yang di-quote.
// Terima: imageMessage, stickerMessage (WebP), documentMessage bertipe image.
// Kembalikan { mediaMessage, ext } atau null.
function detectImageMedia(m, quoted) {
  const realMsg = unwrap(m && m.message);
  const quotedMsg = quoted ? unwrap(quoted.message) : null;

  const fromDirect = (msg) => {
    if (msg.imageMessage) return { mediaMessage: { key: m.key, message: msg }, ext: 'jpg' };
    if (msg.stickerMessage) return { mediaMessage: { key: m.key, message: msg }, ext: 'webp' };
    if (msg.documentMessage && String(msg.documentMessage.mimetype || '').startsWith('image/')) {
      const mt = String(msg.documentMessage.mimetype || '');
      return { mediaMessage: { key: m.key, message: msg }, ext: mt.includes('png') ? 'png' : 'jpg' };
    }
    return null;
  };
  const fromQuoted = (msg) => {
    const qkey = { remoteJid: m.key.remoteJid, id: quoted.stanzaId, participant: quoted.rawSender };
    if (msg.imageMessage) return { mediaMessage: { key: qkey, message: msg }, ext: 'jpg' };
    if (msg.stickerMessage) return { mediaMessage: { key: qkey, message: msg }, ext: 'webp' };
    if (msg.documentMessage && String(msg.documentMessage.mimetype || '').startsWith('image/')) {
      const mt = String(msg.documentMessage.mimetype || '');
      return { mediaMessage: { key: qkey, message: msg }, ext: mt.includes('png') ? 'png' : 'jpg' };
    }
    return null;
  };

  if (realMsg) {
    const hit = fromDirect(realMsg);
    if (hit) return hit;
  }
  if (quotedMsg && quoted) {
    const hit = fromQuoted(quotedMsg);
    if (hit) return hit;
  }
  return null;
}

async function downloadImageBuffer(sock, mediaMessage) {
  const buf = await downloadMediaMessage(mediaMessage, 'buffer', {}, { reuploadRequest: sock?.updateMediaMessage });
  if (!buf || !buf.length) throw new Error('Media kosong.');
  if (buf.length > MAX_IMAGE_BYTES) throw new Error('Gambar terlalu besar (maks 10 MB).');
  return buf;
}

function countPending(from) {
  ensureDir();
  let n = 0;
  try {
    for (const f of fs.readdirSync(REQ_DIR).filter((x) => x.endsWith('.json'))) {
      try {
        const r = JSON.parse(fs.readFileSync(path.join(REQ_DIR, f), 'utf8'));
        if (r.from === from) n++;
      } catch (e) {}
    }
  } catch (e) {}
  return n;
}

// Tulis request ke antrean. kind: 'generate' | 'edit'.
// inputBuffer/inputExt: gambar input (untuk edit) — disimpan sebagai <id>-input.<ext>.
// Kembalikan { ok: true, id } atau { ok: false, reason: 'empty'|'long'|'full' }.
function enqueue({ from, prompt, senderName, kind, inputBuffer, inputExt }) {
  const p = String(prompt || '').trim();
  if (!p) return { ok: false, reason: 'empty' };
  if (p.length > MAX_PROMPT) return { ok: false, reason: 'long' };
  if (countPending(from) >= MAX_PENDING_PER_CHAT) return { ok: false, reason: 'full' };
  ensureDir();
  const id = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const req = {
    id,
    prompt: p,
    from,
    senderName: senderName || '',
    createdAt: Date.now(),
    tries: 0,
    kind: kind === 'edit' ? 'edit' : 'generate',
  };
  if (inputBuffer && inputBuffer.length) {
    const ext = String(inputExt || 'jpg').replace(/[^a-z0-9]/gi, '') || 'jpg';
    const inputName = `${id}-input.${ext}`;
    fs.writeFileSync(path.join(REQ_DIR, inputName), inputBuffer);
    req.inputImage = inputName;
  }
  fs.writeFileSync(path.join(REQ_DIR, `${id}.json`), JSON.stringify(req, null, 2));
  return { ok: true, id };
}

module.exports = {
  REQ_DIR,
  MAX_PROMPT,
  MAX_PENDING_PER_CHAT,
  detectImageMedia,
  downloadImageBuffer,
  countPending,
  enqueue,
};
