'use strict';
// Perintah .edit — edit foto: balas foto (atau kirim foto + caption) dengan
// `.edit <instruksi editnya>`. Sama seperti .gambar dengan foto, tapi khusus
// edit supaya gampang diingat.
//
// Edit tetap lewat antrean Muse (imageQueue + cron gambar-queue-worker),
// karena Gemini via 9Router TIDAK bisa edit foto (images/edits 400, chat
// multimodal hanya mengembalikan teks — dites 2026-11-10). Instruksi edit
// diperbagus dulu jadi instruksi profesional oleh imagePrompt supaya
// hasil editnya lebih akurat dan sesuai yang user mau.
const { detectImageMedia, downloadImageBuffer, enqueue, MAX_PROMPT, MAX_PENDING_PER_CHAT } = require('../utils/imageQueue');
const { enhanceEditInstruction } = require('../utils/imagePrompt');

const HELP_TEXT = `
╔════════════════════════════════════╗
   ✧ ✦  Ｅ Ｄ Ｉ Ｔ  Ｆ Ｏ Ｔ Ｏ  ✦ ✧
╚════════════════════════════════════╝

✏️ *Edit foto, Sayang~*

╭─「 💡 ＣＡＲＡ  ＰＡＫＡＩ 」
│ ⭔ Balas foto yang mau diedit:
│   *${'.'}edit <instruksi editnya>*
│   Contoh:
│   *${'.'}edit ubah jadi gaya anime*
│   *${'.'}edit ganti background jadi pantai*
│   *${'.'}edit buat lebih cerah dan tajam*
│
│ ⭔ Bisa juga kirim foto + caption
│   *.edit <instruksi>* langsung.
╰───────────────────────────
• Hasil editnya aku kirim di sini, tunggu sekitar 1-2 menit ya.
  (Edit lewat Muse — Gemini belum bisa edit foto.)
• Instruksimu aku olah dulu jadi instruksi profesional, supaya
  hasil editnya akurat dan sesuai yang kamu mau.
• Maks ${MAX_PENDING_PER_CHAT} foto antre per chat.
`.trim();

module.exports = {
  name: 'edit',
  aliases: ['ubah', 'editfoto'],
  description: 'Edit foto: balas foto dengan .edit <instruksi>',
  execute: async ({ sock, from, m, text, senderName, quoted }) => {
    try {
      const prompt = String(text || '').trim();
      const media = detectImageMedia(m, quoted);

      if (!media) {
        return await sock.sendMessage(from, { text: HELP_TEXT }, { quoted: m });
      }
      if (!prompt) {
        return await sock.sendMessage(
          from,
          { text: '✏️ *Mau diedit jadi apa, Sayang?*\n\nBalas foto ini lagi dengan:\n*.edit <instruksi editnya>*\n\nContoh: *.edit ubah jadi gaya anime*' },
          { quoted: m }
        );
      }
      if (prompt.length > MAX_PROMPT) {
        return await sock.sendMessage(
          from,
          { text: `⚠️ Instruksinya kepanjangan, Sayang — maks ${MAX_PROMPT} karakter ya.` },
          { quoted: m }
        );
      }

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

      const short = prompt.length > 120 ? prompt.slice(0, 120) + '…' : prompt;
      await sock.sendMessage(
        from,
        { text: `✏️ *Siap, Sayang~*\n\nAku lagi edit fotonya:\n_"${short}"_\n\nEditnya lewat Muse ya (Gemini belum bisa edit foto), tunggu sekitar 1-2 menit, nanti hasil editnya aku kirim di sini. ✨` },
        { quoted: m }
      );
    } catch (err) {
      console.error('Error edit command:', err);
      await sock.sendMessage(
        from,
        { text: '⚠️ *Aduh, maaf kak!*\nGagal mengajukan edit foto, coba lagi ya.' },
        { quoted: m }
      );
    }
  },
};
