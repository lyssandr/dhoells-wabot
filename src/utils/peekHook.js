'use strict';
// Hook pasif anti view-once (Peek): tiap pesan sekali-lihat yang masuk,
// download + simpan ke cache (24 jam) supaya .peek bisa reveal, dan kalau
// mode auto aktif (.peek auto on), teruskan sebagai media permanen ke DM owner.
//
// CATATAN PENTING: WhatsApp tidak mengirim isi media sekali-lihat ke
// perangkat pendamping kelas web — bot ini nyambung sebagai Chrome web, jadi
// download bisa gagal (cuma dapat placeholder). Kalau itu yang terjadi,
// hook mencatatnya dan .peek akan memberi tahu user apa adanya. Supaya
// media beneran sampai, bot harus ganti identitas jadi Android + pairing
// ulang — JANGAN dilakukan tanpa perintah eksplisit Mas (sesi WA taruhannya).
const fs = require('fs');
const path = require('path');
const config = require('../../config');
const { downloadMediaBuffer } = require('./mediaHelper');
const cache = require('./viewOnceCache');

const AUTO_FILE = path.join(__dirname, '..', 'database', 'peek-auto.json');

// State tersimpan di peek-auto.json: { enabled, dest, updatedAt }.
// dest: 'dm' (default — reveal ke DM owner) atau 'same' (reveal di chat asal).
function readState() {
  try {
    return JSON.parse(fs.readFileSync(AUTO_FILE, 'utf8')) || {};
  } catch (e) {
    return {};
  }
}

function writeState(patch) {
  fs.mkdirSync(path.dirname(AUTO_FILE), { recursive: true });
  fs.writeFileSync(AUTO_FILE, JSON.stringify({ ...readState(), ...patch, updatedAt: Date.now() }));
}

function getAutoState() {
  return !!readState().enabled;
}

function setAutoState(enabled) {
  writeState({ enabled: !!enabled });
}

function getDest() {
  return readState().dest === 'same' ? 'same' : 'dm';
}

function setDest(dest) {
  writeState({ dest: dest === 'same' ? 'same' : 'dm' });
}

function ownerJid() {
  return `${String(config.ownerNumber || '').replace(/[^0-9]/g, '')}@s.whatsapp.net`;
}

// Cari isi view-once di dalam pesan (tahan ephemeral di luarnya).
function findViewOnceContent(message) {
  if (!message) return null;
  let m = message;
  if (m.ephemeralMessage?.message) m = m.ephemeralMessage.message;
  return (
    m.viewOnceMessage?.message ||
    m.viewOnceMessageV2?.message ||
    m.viewOnceMessageV2Extension?.message ||
    null
  );
}

// Pilih media dari isi pesan (view-once atau biasa). Kembalikan null kalau
// bukan media yang bisa disimpan.
function pickMedia(inner) {
  if (!inner) return null;
  if (inner.imageMessage) {
    return { kind: 'image', mimetype: inner.imageMessage.mimetype || 'image/jpeg', caption: inner.imageMessage.caption || '' };
  }
  if (inner.videoMessage) {
    return { kind: 'video', mimetype: inner.videoMessage.mimetype || 'video/mp4', caption: inner.videoMessage.caption || '' };
  }
  if (inner.audioMessage) {
    return { kind: 'audio', mimetype: inner.audioMessage.mimetype || 'audio/ogg', caption: '' };
  }
  if (inner.documentMessage) {
    return { kind: 'document', mimetype: inner.documentMessage.mimetype || 'application/octet-stream', caption: inner.documentMessage.caption || '', fileName: inner.documentMessage.fileName || 'file' };
  }
  if (inner.stickerMessage) {
    return { kind: 'sticker', mimetype: 'image/webp', caption: '' };
  }
  return null;
}

function senderLabel(msg) {
  const p = msg.key?.participant || msg.key?.remoteJid || '';
  return String(p).replace(/@.*$/, '').replace(/^[^0-9]+/, '') || p;
}

// Payload kirim-ulang sebagai media PERMANEN (bukan view-once).
function sendPayload(kind, buffer, meta) {
  const from = meta.sender ? ` dari ${meta.sender}` : '';
  const caption = meta.caption
    ? `${meta.caption}\n\n👁️ Sekali-lihat${from} — dijadikan permanen oleh Claryn.`
    : `👁️ Sekali-lihat${from} — dijadikan permanen oleh Claryn.`;
  switch (kind) {
    case 'image': return { image: buffer, caption };
    case 'video': return { video: buffer, caption, mimetype: meta.mimetype || 'video/mp4' };
    case 'audio': return { audio: buffer, mimetype: meta.mimetype || 'audio/ogg' };
    case 'document': return { document: buffer, mimetype: meta.mimetype || 'application/octet-stream', fileName: meta.fileName || 'file' };
    case 'sticker': return { sticker: buffer };
    default: return null;
  }
}

async function passive({ sock, msg, from }) {
  try {
    if (!msg || !msg.message || !msg.key) return null;
    const inner = findViewOnceContent(msg.message);
    if (!inner) return null;
    const media = pickMedia(inner);
    if (!media) return null;

    // Download isi medianya (timeout 15 dtk di downloadMediaBuffer).
    let buffer;
    try {
      buffer = await downloadMediaBuffer({ key: msg.key, message: inner }, sock);
    } catch (e) {
      console.log(`[PEEK] download view-once gagal (${msg.key.id}): ${e.message}`);
      return { ok: false, reason: 'download-failed', error: e.message };
    }
    if (!buffer || !buffer.length) {
      console.log(`[PEEK] view-once kosong (${msg.key.id}) — kemungkinan cuma placeholder web`);
      return { ok: false, reason: 'empty' };
    }

    const meta = {
      id: msg.key.id,
      from,
      sender: senderLabel(msg),
      kind: media.kind,
      mimetype: media.mimetype,
      caption: media.caption || '',
      fileName: media.fileName || '',
      createdAt: Date.now(),
    };
    cache.save(msg.key.id, buffer, meta);
    console.log(`[PEEK] view-once tersimpan (${media.kind}, ${buffer.length} B, id ${msg.key.id})`);

    if (getAutoState()) {
      try {
        const payload = sendPayload(media.kind, buffer, meta);
        if (payload) {
          await sock.sendMessage(ownerJid(), payload);
          console.log(`[PEEK] auto-forward ke owner (${msg.key.id})`);
        }
      } catch (e) {
        console.log('[PEEK] auto-forward gagal:', e.message);
      }
    }
    return { ok: true, id: msg.key.id, kind: media.kind, size: buffer.length };
  } catch (e) {
    console.log('[PEEK] hook error:', e.message);
    return null;
  }
}

module.exports = { passive, getAutoState, setAutoState, getDest, setDest, findViewOnceContent, pickMedia, sendPayload, ownerJid };
