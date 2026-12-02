'use strict';
// Cache media sekali-lihat (view-once) yang bot terima.
//
// Cara kerja: hook pasif (peekHook) menyimpan tiap foto/video sekali-lihat
// yang masuk ke folder ini, keyed by message id (stanzaId). Perintah .peek
// tinggal membaca cache-nya — jadi reveal tetap jalan walau media key di
// salinan quote sudah dihapus WhatsApp (yang memang selalu dihapus).
// Retensi 24 jam + maks 100 file; prune jalan tiap ada simpanan baru.
const fs = require('fs');
const path = require('path');

const CACHE_DIR = path.join(__dirname, '..', 'database', 'viewonce-cache');
const MAX_AGE_MS = 24 * 60 * 60 * 1000; // 24 jam
const MAX_FILES = 100;

function ensureDir() {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
}

function safeId(id) {
  return String(id || '').replace(/[^A-Za-z0-9_-]/g, '_');
}

function extFor(mimetype, kind) {
  const m = String(mimetype || '').toLowerCase();
  if (m.includes('png')) return 'png';
  if (m.includes('webp')) return 'webp';
  if (m.includes('gif')) return 'gif';
  if (m.includes('mp4')) return 'mp4';
  if (m.includes('ogg') || m.includes('opus')) return 'ogg';
  if (m.includes('mp3') || m.includes('mpeg')) return 'mp3';
  if (m.includes('pdf')) return 'pdf';
  if (kind === 'video') return 'mp4';
  if (kind === 'audio') return 'ogg';
  if (kind === 'sticker') return 'webp';
  if (kind === 'document') return 'bin';
  return 'jpg';
}

function mediaPath(id, ext) {
  return path.join(CACHE_DIR, `${safeId(id)}.${ext}`);
}

function metaPath(id) {
  return path.join(CACHE_DIR, `${safeId(id)}.json`);
}

// Hapus file kedaluwarsa (>24 jam, patokan meta.createdAt kalau ada,
// kalau tidak ada meta pakai mtime file) + jaga jumlah file <= MAX_FILES.
function prune() {
  try {
    ensureDir();
    const now = Date.now();
    const files = fs.readdirSync(CACHE_DIR)
      .filter((f) => !f.endsWith('.json'))
      .map((f) => {
        const full = path.join(CACHE_DIR, f);
        let ts = fs.statSync(full).mtimeMs;
        try {
          const meta = JSON.parse(fs.readFileSync(metaPath(f.replace(/\.[^.]+$/, '')), 'utf8'));
          if (meta.createdAt) ts = meta.createdAt;
        } catch (e) { /* tanpa meta, pakai mtime */ }
        return { f, full, ts };
      })
      .sort((a, b) => a.ts - b.ts);
    for (const { f, full, ts } of files) {
      if (now - ts > MAX_AGE_MS) {
        fs.rmSync(full, { force: true });
        fs.rmSync(metaPath(f.replace(/\.[^.]+$/, '')), { force: true });
      }
    }
    const fresh = fs.readdirSync(CACHE_DIR)
      .filter((f) => !f.endsWith('.json'))
      .map((f) => {
        const full = path.join(CACHE_DIR, f);
        let ts = fs.statSync(full).mtimeMs;
        try {
          const meta = JSON.parse(fs.readFileSync(metaPath(f.replace(/\.[^.]+$/, '')), 'utf8'));
          if (meta.createdAt) ts = meta.createdAt;
        } catch (e) { /* tanpa meta, pakai mtime */ }
        return { f, full, ts };
      })
      .sort((a, b) => a.ts - b.ts);
    while (fresh.length > MAX_FILES) {
      const oldest = fresh.shift();
      fs.rmSync(oldest.full, { force: true });
      fs.rmSync(metaPath(oldest.f.replace(/\.[^.]+$/, '')), { force: true });
    }
  } catch (e) {
    // prune gagal diam-diam — jangan merusak alur utama
  }
}

function save(id, buffer, meta) {
  ensureDir();
  prune();
  const ext = extFor(meta.mimetype, meta.kind);
  fs.writeFileSync(mediaPath(id, ext), buffer);
  fs.writeFileSync(metaPath(id), JSON.stringify({ ...meta, id, ext, createdAt: meta.createdAt || Date.now() }, null, 2));
  return { ext };
}

function get(id) {
  try {
    ensureDir();
    const metaFile = metaPath(id);
    if (!fs.existsSync(metaFile)) return null;
    const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
    if (Date.now() - (meta.createdAt || 0) > MAX_AGE_MS) return null;
    const file = mediaPath(id, meta.ext || 'jpg');
    if (!fs.existsSync(file)) return null;
    return { meta, buffer: fs.readFileSync(file) };
  } catch (e) {
    return null;
  }
}

function list() {
  try {
    ensureDir();
    const now = Date.now();
    return fs.readdirSync(CACHE_DIR)
      .filter((f) => f.endsWith('.json'))
      .map((f) => {
        try { return JSON.parse(fs.readFileSync(path.join(CACHE_DIR, f), 'utf8')); } catch { return null; }
      })
      .filter(Boolean)
      .filter((it) => now - (it.createdAt || 0) <= MAX_AGE_MS)
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  } catch (e) {
    return [];
  }
}

module.exports = { CACHE_DIR, MAX_AGE_MS, MAX_FILES, save, get, list, prune, extFor };
