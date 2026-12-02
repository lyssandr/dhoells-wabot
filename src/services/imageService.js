'use strict';
// Service: kirim hasil generate foto (.gambar) ke chat yang meminta.
// Dijalankan dari index.js saat bot tersambung (pola sama seperti
// notificationService / dreamService). Poll tiap 20 detik:
// - image-results/<id>.jpg|.png + <id>.json {id, from, prompt}
//   -> kirim foto + hapus kedua file.
// - image-results/<id>.failed.json {id, from, error}
//   -> kirim pesan gagal + hapus.
// - image-requests/<id>.json yang lebih tua dari 10 menit tanpa hasil
//   -> beri tahu user + hapus (supaya tidak menunggu selamanya).
// Semua dibungkus try/catch supaya tidak pernah menjatuhkan bot.
const fs = require('fs');
const path = require('path');

const REQ_DIR = path.join(__dirname, '..', 'database', 'image-requests');
const RES_DIR = path.join(__dirname, '..', 'database', 'image-results');
const POLL_MS = 10 * 1000;
const STALE_MS = 10 * 60 * 1000;
const IMAGE_EXTS = ['.jpg', '.jpeg', '.png'];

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

async function deliverImages(sock) {
  for (const f of listFiles(RES_DIR, IMAGE_EXTS)) {
    const ext = IMAGE_EXTS.find((e) => f.endsWith(e));
    const id = f.slice(0, -ext.length);
    const metaPath = path.join(RES_DIR, `${id}.json`);
    const meta = readJson(metaPath);
    if (!meta || !meta.from) continue;
    const imgPath = path.join(RES_DIR, f);
    try {
      const buf = fs.readFileSync(imgPath);
      if (!buf.length) continue;
      const isEdit = meta.kind === 'edit';
      await sock.sendMessage(meta.from, {
        image: buf,
        caption: isEdit
          ? `✏️ *Ini hasil editnya, Sayang~* ✨\n\n_"${String(meta.prompt || '').slice(0, 200)}"_`
          : `🎨 *Ini fotonya, Sayang~* ✨\n\n_"${String(meta.prompt || '').slice(0, 200)}"_`,
      });
      console.log(`[GAMBAR] terkirim ke ${meta.from} (${id})`);
    } catch (e) {
      console.log('[GAMBAR] gagal kirim:', e.message);
      continue; // file belum dihapus, dicoba lagi di poll berikutnya
    }
    rm(imgPath);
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
        text: `⚠️ *Aduh, maaf Sayang~*\nFotonya gagal aku buatin (${meta.error || 'error tidak diketahui'}). Coba lagi dengan deskripsi lain ya.`,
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
          text: '⚠️ *Aduh, maaf Sayang~*\nFotonya kelamaan digenerate, jadi aku batalkan. Coba kirim lagi ya.',
        });
      } catch (e) {}
      rm(path.join(REQ_DIR, f));
    }
  }
}

async function pollOnce(sock) {
  await deliverImages(sock);
  await deliverFailures(sock);
  await handleStaleRequests(sock);
}

function startImageService(sock) {
  if (!sock) return;
  if (intervalTimer) clearInterval(intervalTimer);
  console.log(`[GAMBAR] image service aktif (poll ${POLL_MS / 1000} detik)`);
  intervalTimer = setInterval(() => {
    pollOnce(sock).catch((e) => console.log('[GAMBAR] poll error:', e.message));
  }, POLL_MS);
}

module.exports = { startImageService, pollOnce };
