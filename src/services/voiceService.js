'use strict';
// Service: kirim hasil voice note (.vn) ke chat yang meminta.
// Dijalankan dari index.js saat bot tersambung (pola sama seperti
// imageService). Poll tiap 5 detik:
// - voice-results/<id>.opus + <id>.json {id, from, text, senderName}
//   -> kirim sebagai voice note (ptt) + hapus kedua file.
// - voice-results/<id>.failed.json {id, from, error}
//   -> kirim pesan gagal + hapus.
// - voice-requests/<id>.json yang lebih tua dari 10 menit tanpa hasil
//   -> beri tahu user + hapus (supaya tidak menunggu selamanya).
// Semua dibungkus try/catch supaya tidak pernah menjatuhkan bot.
const fs = require('fs');
const path = require('path');

const REQ_DIR = path.join(__dirname, '..', 'database', 'voice-requests');
const RES_DIR = path.join(__dirname, '..', 'database', 'voice-results');
const POLL_MS = 5 * 1000; // cepat: cek tiap 5 detik (perintah Mas: super fast)
const STALE_MS = 10 * 60 * 1000;

// Disimpan supaya start ulang (mis. reconnect) mematikan interval lama
// dulu, mengikuti pola notificationService. Tanpa ini tiap reconnect
// menambah satu interval polling yang tidak pernah berhenti.
let intervalTimer = null;

function listFiles(dir, exts) {
  try {
    return fs.readdirSync(dir).filter((f) => exts.some((e) => f.endsWith(e)));
  } catch (e) {
    return [];
  }
}

function readJson(filePath) {
  try { return JSON.parse(fs.readFileSync(filePath, 'utf8')); } catch (e) { return null; }
}

function rm(filePath) {
  try { fs.unlinkSync(filePath); } catch (e) {}
}

async function deliverVoice(sock) {
  for (const f of listFiles(RES_DIR, ['.opus'])) {
    const id = f.slice(0, -'.opus'.length);
    const metaPath = path.join(RES_DIR, `${id}.json`);
    const meta = readJson(metaPath);
    if (!meta || !meta.from) continue;
    const audioPath = path.join(RES_DIR, f);
    try {
      const buf = fs.readFileSync(audioPath);
      if (!buf.length) continue;
      await sock.sendMessage(meta.from, {
        audio: buf,
        mimetype: 'audio/ogg; codecs=opus',
        ptt: true,
      });
      console.log(`[VN] terkirim ke ${meta.from} (${id})`);
    } catch (e) {
      console.log('[VN] gagal kirim:', e.message);
      continue; // file belum dihapus, dicoba lagi di poll berikutnya
    }
    rm(audioPath);
    rm(metaPath);
  }
}

async function deliverFailures(sock) {
  for (const f of listFiles(RES_DIR, ['.failed.json'])) {
    const id = f.slice(0, -'.failed.json'.length);
    const meta = readJson(path.join(RES_DIR, f));
    if (!meta || !meta.from) { rm(path.join(RES_DIR, f)); continue; }
    try {
      await sock.sendMessage(meta.from, {
        text: `⚠️ *Aduh, maaf ya kak!*\nVoice note-nya gagal aku buatin (${meta.error || 'error tidak diketahui'}). Coba tanya lagi ya.`,
      });
    } catch (e) {}
    rm(path.join(RES_DIR, f));
  }
}

async function handleStaleRequests(sock) {
  for (const f of listFiles(REQ_DIR, ['.json'])) {
    const req = readJson(path.join(REQ_DIR, f));
    if (!req || !req.from || !req.createdAt) continue;
    if (Date.now() - req.createdAt > STALE_MS) {
      try {
        await sock.sendMessage(req.from, {
          text: '⚠️ *Aduh, maaf ya kak!*\nVoice note-nya kelamaan dibuat, jadi aku batalkan. Coba kirim lagi ya.',
        });
      } catch (e) {}
      rm(path.join(REQ_DIR, f));
    }
  }
}

async function pollOnce(sock) {
  await deliverVoice(sock);
  await deliverFailures(sock);
  await handleStaleRequests(sock);
}

function startVoiceService(sock) {
  if (!sock) return;
  if (intervalTimer) clearInterval(intervalTimer);
  console.log(`[VN] voice service aktif (poll ${POLL_MS / 1000} detik)`);
  intervalTimer = setInterval(() => {
    pollOnce(sock).catch((e) => console.log('[VN] poll error:', e.message));
  }, POLL_MS);
}

module.exports = { startVoiceService, pollOnce };
