'use strict';
// Perintah .gambar — buat foto baru LANGSUNG via Gemini (cepat, ~30 detik),
// atau edit foto: balas foto (atau kirim foto + caption) dengan
// `.gambar <instruksi editnya>`.
//
// Generate (tanpa foto):
//   1. Deskripsi user diperbagus dulu jadi prompt profesional oleh "skill"
//      imagePrompt (prompt engineer) — hasil lebih bagus & sesuai yang user mau.
//   2. Generate langsung via Gemini 9Router (src/utils/geminiImage.js),
//      tanpa antrean. Hasil dikirim langsung ke chat.
//   3. Kalau Gemini gagal -> fallback ke antrean Muse (imageQueue, ~2 menit).
// Edit (dengan foto):
//   Gemini via 9Router TIDAK bisa edit foto (images/edits 400, chat
//   multimodal hanya mengembalikan teks — dites 2026-11-10), jadi edit
//   tetap lewat antrean Muse. Instruksi edit tetap diperbagus dulu oleh
//   imagePrompt supaya hasil editnya lebih akurat.
const { detectImageMedia, downloadImageBuffer, enqueue, MAX_PROMPT, MAX_PENDING_PER_CHAT } = require('../utils/imageQueue');
const { generateImage } = require('../utils/geminiImage');
const { enhanceGeneratePrompt, enhanceEditInstruction } = require('../utils/imagePrompt');

const HELP_TEXT = `
╔════════════════════════════════════╗
   ✧ ✦  Ｇ Ｅ Ｎ Ｅ Ｒ Ａ Ｔ Ｅ  Ｆ Ｏ Ｔ Ｏ  ✦ ✧
╚════════════════════════════════════╝

🎨 *Minta aku buatkan foto, Sayang~*

╭─「 💡 ＣＡＲＡ  ＰＡＫＡＩ 」
│ ⭔ Buat foto baru (Gemini, cepat ~30 detik):
│   *${'.'}gambar <deskripsi fotonya>*
│   Contoh:
│   *${'.'}gambar kucing oren pakai syal merah*
│   *${'.'}gambar mobil Supra mk4 di jalan Tokyo hujan*
│
│ ⭔ Edit foto (balas foto / kirim foto + caption):
│   *${'.'}gambar <instruksi editnya>*
│   Contoh:
│   *${'.'}gambar ubah jadi gaya anime*
│   *${'.'}gambar ganti background jadi pantai*
╰───────────────────────────
• Buat foto baru langsung via Gemini ⚡ (~30 detik).
• Edit foto lewat Muse, tunggu sekitar 1-2 menit ya.
• Deskripsimu aku olah dulu jadi prompt profesional, supaya hasilnya
  bagus dan sesuai yang kamu mau.
• Maks ${MAX_PENDING_PER_CHAT} foto antre per chat (untuk edit / fallback).
`.trim();

function shortPrompt(p) {
  return p.length > 120 ? p.slice(0, 120) + '…' : p;
}

module.exports = {
  name: 'gambar',
  aliases: ['image', 'gen', 'buatin'],
  description: 'Buat foto via Gemini (cepat ~30 detik), atau edit foto (balas foto)',
  execute: async ({ sock, from, m, text, senderName, quoted }) => {
    try {
      const prompt = String(text || '').trim();
      const media = detectImageMedia(m, quoted);
      const isEdit = !!media;

      if (!prompt && !media) {
        return await sock.sendMessage(from, { text: HELP_TEXT }, { quoted: m });
      }
      if (!prompt && media) {
        return await sock.sendMessage(
          from,
          { text: '🎨 *Mau diedit jadi apa, Sayang?*\n\nBalas foto ini lagi dengan:\n*.gambar <instruksi editnya>*\n\nContoh: *.gambar ubah jadi gaya anime*' },
          { quoted: m }
        );
      }
      if (prompt.length > MAX_PROMPT) {
        return await sock.sendMessage(
          from,
          { text: `⚠️ Deskripsinya kepanjangan, Sayang — maks ${MAX_PROMPT} karakter ya.` },
          { quoted: m }
        );
      }

      // ============ EDIT (ada foto) -> antrean Muse ============
      if (isEdit) {
        let inputBuffer = null;
        let inputExt = null;
        try {
          inputBuffer = await downloadImageBuffer(sock, media.mediaMessage);
          inputExt = media.ext;
        } catch (e) {
          return await sock.sendMessage(
            from,
            { text: `⚠️ *Aduh, maaf kak!*\nGagal mengunduh fotonya (${e.message || 'error tidak diketahui'}). Coba kirim ulang fotonya ya.` },
            { quoted: m }
          );
        }
        // Perbagus instruksi edit jadi instruksi profesional (fallback: asli).
        const enhanced = await enhanceEditInstruction(prompt);
        const res = enqueue({ from, prompt: enhanced, senderName, kind: 'edit', inputBuffer, inputExt });
        if (!res.ok) {
          if (res.reason === 'full') {
            return await sock.sendMessage(
              from,
              { text: `⏳ Antrean edit di chat ini lagi penuh (${MAX_PENDING_PER_CHAT} foto). Tunggu yang sekarang selesai dulu ya, Sayang.` },
              { quoted: m }
            );
          }
          return await sock.sendMessage(
            from,
            { text: '⚠️ *Aduh, maaf kak!*\nGagal mengajukan edit foto, coba lagi ya.' },
            { quoted: m }
          );
        }
        return await sock.sendMessage(
          from,
          {
            text: `✏️ *Siap, Sayang~*\n\nAku lagi edit fotonya:\n_"${shortPrompt(prompt)}"_\n\nEditnya lewat Muse ya (Gemini belum bisa edit foto), tunggu sekitar 1-2 menit, nanti hasil editnya aku kirim di sini. ✨`,
          },
          { quoted: m }
        );
      }

      // ============ GENERATE (tanpa foto) -> Gemini langsung ============
      await sock.sendMessage(
        from,
        {
          text: `🎨 *Siap, Sayang~*\n\nAku lagi buatin fotonya (Gemini, cepat):\n_"${shortPrompt(prompt)}"_\n\nTunggu sekitar 30 detik ya. ✨`,
        },
        { quoted: m }
      );
      // Perbagus deskripsi jadi prompt profesional (fallback: asli).
      const enhanced = await enhanceGeneratePrompt(prompt);
      try {
        const buf = await generateImage(enhanced);
        await sock.sendMessage(
          from,
          {
            image: buf,
            caption: `🎨 *Ini fotonya, Sayang~*\n\n_"${shortPrompt(prompt)}"_\n\nDibuat via Gemini ⚡`,
          },
          { quoted: m }
        );
      } catch (e) {
        console.error('Gemini generate gagal, fallback ke antrean Muse:', e.message);
        const res = enqueue({ from, prompt, senderName, kind: 'generate' });
        if (!res.ok) {
          return await sock.sendMessage(
            from,
            { text: '⚠️ *Aduh, maaf kak!*\nGemini lagi error dan antreannya penuh, coba lagi sebentar ya.' },
            { quoted: m }
          );
        }
        await sock.sendMessage(
          from,
          { text: '⚠️ Gemini lagi bermasalah, Sayang — aku proses lewat Muse, tunggu sekitar 1-2 menit ya. ✨' },
          { quoted: m }
        );
      }
    } catch (err) {
      console.error('Error gambar command:', err);
      await sock.sendMessage(
        from,
        { text: '⚠️ *Aduh, maaf kak!*\nGagal membuat foto, coba lagi ya.' },
        { quoted: m }
      );
    }
  },
};
