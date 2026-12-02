'use strict';
// Helper antrean chat Palee (.palee).
// Menulis request JSON ke src/database/chat-requests/.
// Teks pertanyaan DITULIS APA ADANYA — worker terjadwal (cron
// palee-chat-worker) yang menjawab langsung sebagai Palee (Muse),
// dengan konteks memori botwa (aiMemory.json: riwayat sesi + profil)
// + memori Palee (MEMORY.md). chatService mengirim jawabannya ke chat.
// Pola ini meniru voiceQueue.js (.vn) dan imageQueue.js (.gambar).
const fs = require('fs');
const path = require('path');

const REQ_DIR = path.join(__dirname, '..', 'database', 'chat-requests');
const MAX_TEXT = 2000; // pertanyaan maks 2000 karakter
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
function enqueue({ from, text, senderNumber, senderName, isOwner, isGroup, groupName }) {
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
    senderNumber: senderNumber || '',
    senderName: senderName || '',
    isOwner: !!isOwner,
    isGroup: !!isGroup,
    groupName: groupName || '',
    createdAt: Date.now(),
    tries: 0,
    kind: 'palee',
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
