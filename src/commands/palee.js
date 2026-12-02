'use strict';
// Perintah .palee — tanya langsung ke Palee (Muse), bukan ke model bot.
//
// TES 19 Nov 2026 (perintah Mas): respon BOTWATSAP langsung dari Palee.
// Mas ketik di PC bot, jawabannya dari aku (Palee) langsung, dengan
// konteks memori botwa + memori Palee.
//
// Cara pakai (masa tes — PC saja, owner saja):
//   .palee <pertanyaan>
//   Contoh: .palee kamu ingat aku lagi belajar apa?
//
// Alur:
//   1. Pertanyaan masuk antrean chat-requests (chatQueue.js).
//   2. Worker cron palee-chat-worker (tiap 1 menit) menjawab sebagai
//      Palee, pakai konteks memori botwa (aiMemory: riwayat sesi PC +
//      profil pengirim) + memori Palee (MEMORY.md).
//   3. chatService mengirim jawabannya ke PC (~30-60 detik).
// Jalur AI lama (Agnes/GLM via askClaryn) TIDAK disentuh sama sekali.
const { enqueue, MAX_TEXT, MAX_PENDING_PER_CHAT } = require('../utils/chatQueue');

const HELP_TEXT = `
╔════════════════════════════════════╗
   ✧ ✦  Ｔ Ａ Ｎ Ｙ Ａ  Ｐ Ａ Ｌ Ｅ Ｅ  ✦ ✧
╚════════════════════════════════════╝

💭 *Tanya langsung ke Palee (Muse)*

╭─「 💡 ＣＡＲＡ  ＰＡＫＡＩ 」
│ ⭔ *.palee <pertanyaanmu>*
│   Contoh:
│   *.palee kamu ingat aku lagi belajar apa?*
│   *.palee jadwal kuliah besok apa aja?*
╰───────────────────────────
• Dijawab langsung oleh Palee, pakai memori
  botwa + memori Palee — tunggu sebentar
  ya (~30-60 detik).
• Masa tes: khusus chat pribadi (PC)
  dan khusus Kak Musa dulu.
• Maks ${MAX_PENDING_PER_CHAT} pertanyaan antre per chat.
`.trim();

module.exports = {
  name: 'palee',
  aliases: ['pale', 'tanyapalee'],
  description: 'Tanya langsung ke Palee (Muse), dijawab dari memori botwa + memori Palee',
  execute: async ({ sock, from, m, text, senderName, senderNumber, isOwner, isGroup }) => {
    try {
      if (isGroup) {
        return await sock.sendMessage(from, { text: '💭 *.palee* masih masa tes, khusus chat pribadi (PC) dulu ya.' }, { quoted: m });
      }
      if (!isOwner) {
        return await sock.sendMessage(from, { text: '🔒 *.palee* masih masa tes, khusus Kak Musa dulu ya.' }, { quoted: m });
      }
      const question = String(text || '').trim();
      if (!question) {
        return await sock.sendMessage(from, { text: HELP_TEXT }, { quoted: m });
      }
      const res = enqueue({ from, text: question, senderNumber, senderName, isOwner, isGroup, groupName: '' });
      if (!res.ok) {
        if (res.reason === 'long') {
          return await sock.sendMessage(from, { text: `⚠️ Kepanjangan ya Mas, maks ${MAX_TEXT} karakter.` }, { quoted: m });
        }
        if (res.reason === 'full') {
          return await sock.sendMessage(from, { text: `⏳ Antrean .palee lagi penuh (${MAX_PENDING_PER_CHAT}). Tunggu jawaban yang sekarang selesai dulu ya, Mas.` }, { quoted: m });
        }
        return await sock.sendMessage(from, { text: '⚠️ Gagal mengajukan pertanyaan, coba lagi ya Mas.' }, { quoted: m });
      }
      await sock.sendMessage(from, { text: '💭 Oke Mas, aku yang jawab langsung ya, tunggu sebentar (~30-60 detik).' }, { quoted: m });
    } catch (err) {
      console.error('Error palee command:', err);
      await sock.sendMessage(from, { text: '⚠️ Aduh Mas, .palee-nya gagal, coba lagi ya.' }, { quoted: m });
    }
  },
};
