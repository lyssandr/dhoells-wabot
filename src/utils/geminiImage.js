'use strict';
// Generate gambar LANGSUNG via Gemini (9Router) — jalur cepat, ~30 detik.
// Dipakai .gambar untuk buat foto baru (tanpa antrean).
//
// CATATAN (hasil tes 2026-11-10): Gemini via 9Router HANYA bisa generate
// (text-to-image, POST /v1/images/generations). Edit foto (image-to-image)
// TIDAK didukung:
//   - POST /v1/images/edits -> HTTP 400 "Invalid Server Action request"
//   - chat completions multimodal (image input) -> hanya mengembalikan teks
//     (deskripsi prompt), bukan gambar.
// Jadi edit foto tetap lewat antrean Muse (src/utils/imageQueue.js).
const config = require('../../config.js');

// .gambar TETAP lewat 9Router VM (20132) — bridge Antigravity (20141) TIDAK
// punya endpoint /v1/images/generations (tes 2026-11-12: HTTP 404 Not Found).
// Chat Claryn sudah langsung bridge; hanya generate gambar yang masih 9Router.
const IMAGE_BASE_URL = 'http://127.0.0.1:20132/v1';

const MODEL = 'ag/gemini-3.8-flash-high';
const SIZE = '1024x1024';
const TIMEOUT_MS = 120000;

// Generate 1 gambar dari prompt. Kembalikan Buffer (JPEG).
// Throw Error kalau gagal (HTTP error / respons tanpa gambar / timeout).
async function generateImage(prompt) {
  const p = String(prompt || '').trim();
  if (!p) throw new Error('Prompt kosong.');
  const res = await fetch(`${IMAGE_BASE_URL}/images/generations`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.ai.apiKey}`,
    },
    body: JSON.stringify({ model: MODEL, prompt: p, size: SIZE, n: 1 }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Gemini images HTTP ${res.status}: ${text.slice(0, 200)}`);
  let j = null;
  try { j = JSON.parse(text); } catch (e) { throw new Error('Respons Gemini bukan JSON.'); }
  const b64 = j.data && j.data[0] && j.data[0].b64_json;
  if (!b64) throw new Error('Gemini tidak mengembalikan gambar.');
  const buf = Buffer.from(b64, 'base64');
  if (!buf.length) throw new Error('Gambar Gemini kosong.');
  return buf;
}

module.exports = { generateImage, MODEL };
