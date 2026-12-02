'use strict';
// "Skill" pembuatan gambar profesional: ubah deskripsi singkat user jadi
// prompt gambar yang detail & profesional (bahasa Inggris), supaya hasil
// generate/edit lebih bagus dan sesuai yang user mau.
// Caranya: panggil chat completions (Gemini) dengan system prompt
// prompt-engineer. Kalau gagal/timeout/respons aneh, kembalikan prompt
// asli user (fallback) — generate/edit tetap jalan.
const config = require('../../config.js');

const MODEL = 'gemini-3.8-flash-medium'; // diubah 2026-11-12: nama model bridge (tanpa prefix ag/) karena enhance kini lewat bridge 20141
const TIMEOUT_MS = 25000;
const MAX_ENHANCED = 1200;

const SYSTEM_GENERATE = 'You are a professional image prompt engineer. The user gives a short image request (Indonesian or English). Expand it into ONE detailed, professional image generation prompt in English. Keep the user\'s subject, style, mood and intent exactly — do not add new subjects or change the scene. Add: visual style (photorealistic, anime, cartoon, 3D render, etc. as the user asked; default photorealistic), lighting, composition, camera and lens (for photos), color palette, atmosphere, and quality terms (highly detailed, sharp focus). Output ONLY the final prompt text, no explanation, no quotes, no markdown, no preamble.';

const SYSTEM_EDIT = 'You are a professional photo editor. The user gives a short edit instruction for a photo (Indonesian or English). Rewrite it as ONE clear, specific image-editing instruction in English. Keep the user\'s intent exactly — do not change the subject, face, identity or composition unless the user explicitly asked. Be specific about what should change and what must stay the same. Output ONLY the instruction text, no explanation, no quotes, no markdown, no preamble.';

async function enhance(userText, systemPrompt) {
  const t = String(userText || '').trim();
  if (!t) return t;
  try {
    const res = await fetch(`${config.ai.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.ai.apiKey}`,
      },
      body: JSON.stringify({
        model: MODEL,
        stream: false,
        temperature: 0.7,
        max_tokens: 400,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: t },
        ],
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const text = await res.text();
    if (!res.ok) return t;
    let j = null;
    try { j = JSON.parse(text); } catch (e) { return t; }
    const out = j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
    const cleaned = String(out || '').trim().replace(/^["']|["']$/g, '').trim();
    if (!cleaned || cleaned.length > MAX_ENHANCED) return t;
    return cleaned;
  } catch (e) {
    return t;
  }
}

// Ubah deskripsi singkat jadi prompt generate yang profesional & detail.
async function enhanceGeneratePrompt(userPrompt) {
  return enhance(userPrompt, SYSTEM_GENERATE);
}

// Ubah instruksi edit singkat jadi instruksi edit yang jelas & spesifik.
async function enhanceEditInstruction(userInstruction) {
  return enhance(userInstruction, SYSTEM_EDIT);
}

module.exports = { enhanceGeneratePrompt, enhanceEditInstruction };
