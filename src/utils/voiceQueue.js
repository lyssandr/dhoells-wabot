'use strict';
// Helper antrean voice note (.vn).
// Menulis request JSON ke src/database/voice-requests/.
// Teks jawabannya SUDAH dibuat oleh command vn.js (via askClaryn,
// dengan konteks grup + profil pengirim) — worker terjadwal (cron
// vn-queue-worker) tinggal mengubah teks jadi audio VN (TTS Vanessa),
// lalu mengunggah .opus ke voice-results. voiceService yang mengirim
// VN-nya ke chat.
// Pola ini meniru imageQueue.js (.gambar/.edit).
const fs = require('fs');
const path = require('path');

const REQ_DIR = path.join(__dirname, '..', 'database', 'voice-requests');
const MAX_TEXT = 600; // ~40-50 detik VN, cukup untuk jawaban singkat
const MAX_PENDING_PER_CHAT = 3;

function ensureDir() {
  try { fs.mkdirSync(REQ_DIR, { recursive: true }); } catch (e) {}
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

// Tulis request ke antrean.
// Kembalikan { ok: true, id } atau { ok: false, reason: 'empty'|'long'|'full' }.
function enqueue({ from, text, senderName, question }) {
  const t = String(text || '').trim();
  if (!t) return { ok: false, reason: 'empty' };
  if (t.length > MAX_TEXT) return { ok: false, reason: 'long' };
  if (countPending(from) >= MAX_PENDING_PER_CHAT) return { ok: false, reason: 'full' };
  ensureDir();
  const id = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const req = {
    id,
    text: t,
    from,
    senderName: senderName || '',
    question: String(question || '').slice(0, 200),
    createdAt: Date.now(),
    tries: 0,
    kind: 'answer',
  };
  fs.writeFileSync(path.join(REQ_DIR, `${id}.json`), JSON.stringify(req, null, 2));
  return { ok: true, id };
}

module.exports = {
  REQ_DIR,
  MAX_TEXT,
  MAX_PENDING_PER_CHAT,
  countPending,
  enqueue,
};
