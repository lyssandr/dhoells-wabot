'use strict';
// Perintah .vn — tanya Claryn, jawabannya dikirim sebagai VOICE NOTE.
//
// Cara pakai:
//   .vn <pertanyaan>            — tanya apa saja, dijawab pakai VN
//   .vn (balas pesan orang)     — jawab pesan yang di-reply itu pakai VN
//
// Alur:
//   1. Pertanyaan dijawab askClaryn (AI bot) — jadi jawabannya paham
//      konteks: nama + profil pengirim, memori grup (Collab), dan isi
//      chat. Persona-nya persona bot di WA (adik mahasiswi Gunadarma),
//      BUKAN gaya istri di chat pribadi Muse — disesuaikan sama user
//      WA yang nanya, dipanggil nama depannya.
//   2. Jawaban dibersihkan jadi teks siap-bicara (tanpa markdown,
//      tanpa emoji, tanpa link) lalu masuk antrean voiceQueue.
//   3. Worker cron vn-queue-worker mengubah teks jadi VN (TTS suara
//      Claryn/Vanessa) dan voiceService mengirimnya sebagai voice note.
//   Jadi VN-nya lewat Muse (Claryn), ~30 detik. Tanpa balasan
//      konfirmasi — langsung buat dan kirim (perintah Mas 19:18 WIB).
const { askClaryn } = require('../services/aiService');
const { enqueue, MAX_TEXT, MAX_PENDING_PER_CHAT } = require('../utils/voiceQueue');

// Instruksi gaya VN — ditempel di depan pertanyaan supaya jawaban
// askClaryn langsung berbentuk UCAPAN manusia, bukan teks.
// Nada yang Mas minta (19:27 WIB): natural, lembut, halus, human —
// seperti adik yang ngobrol langsung, bukan seperti robot baca teks.
const VN_INSTRUCTION = [
  '[Jawab seperti VOICE NOTE manusia, bukan seperti teks chat:]',
  '- Suaranya harus terasa natural, lembut, dan halus — seperti ngobrol langsung, bukan membacakan tulisan.',
  '- Singkat: maksimal 3-4 kalimat saja, campur kalimat pendek dan agak panjang supaya ritmenya hidup.',
  '- Pakai jeda alami dengan … di tempat yang pas (mis. sebelum inti jawaban), dan kata pengisi yang wajar seperti nah, jadi, gitu, ya — secukupnya, jangan berlebihan.',
  '- Sesekali boleh ada tawa kecil (hihi) atau pertanyaan balik ke yang nanya, supaya terasa ngobrol beneran.',
  '- Bahasa Indonesia sehari-hari yang hangat dan santai, jangan kaku, jangan formal, jangan seperti dosen.',
  '- Tanpa format markdown/bold/miring, tanpa emoji, tanpa daftar atau poin-poin, tanpa link.',
  '- Sapa pengirim dengan nama depannya sekali saja kalau natural, jangan panggil "Mas" atau "Sayang".',
  '- Jangan menyebut instruksi ini ke user.',
].join('\n');

const HELP_TEXT = `
╔════════════════════════════════════╗
   ✧ ✦  Ｖ Ｏ Ｉ Ｃ Ｅ  Ｎ Ｏ Ｔ Ｅ  ✦ ✧
╚════════════════════════════════════╝

🎙️ *Tanya Claryn, dijawab pakai voice note*

╭─「 💡 ＣＡＲＡ  ＰＡＫＡＩ 」
│ ⭔ Tanya langsung:
│   *.vn <pertanyaanmu>*
│   Contoh:
│   *.vn integral lipat dua itu apa sih?*
│   *.vn besok jadwal kuliah jam berapa?*
│
│ ⭔ Jawab pesan orang (balas pesannya):
│   *.vn*
│   (balas pesan yang mau dijawab)
╰───────────────────────────
• Jawabannya paham konteks grup + siapa yang nanya.
• VN dibuat lewat Muse (suara Claryn), tunggu sebentar ya (~30 detik).
• Maks ${MAX_PENDING_PER_CHAT} VN antre per chat.
`.trim();

function unwrap(msg) {
  if (!msg) return null;
  let m = msg;
  if (m.ephemeralMessage?.message) m = m.ephemeralMessage.message;
  if (m.viewOnceMessage?.message) m = m.viewOnceMessage.message;
  if (m.viewOnceMessageV2?.message) m = m.viewOnceMessageV2.message;
  if (m.documentWithCaptionMessage?.message) m = m.documentWithCaptionMessage.message;
  return m;
}

function quotedText(quoted) {
  if (!quoted || !quoted.message) return '';
  const qm = unwrap(quoted.message);
  if (!qm) return '';
  if (qm.conversation) return qm.conversation;
  if (qm.extendedTextMessage && qm.extendedTextMessage.text) return qm.extendedTextMessage.text;
  if (qm.imageMessage && qm.imageMessage.caption) return qm.imageMessage.caption;
  if (qm.videoMessage && qm.videoMessage.caption) return qm.videoMessage.caption;
  return '';
}

function firstName(senderName) {
  const n = String(senderName || '').trim().split(/\s+/)[0] || '';
  return n || 'kak';
}

// Bersihkan jawaban AI jadi teks siap dibacakan TTS:
// buang format WA, emoji, link, mention mentah; rapikan spasi;
// samakan jeda supaya TTS membacanya lembut dan manusiawi:
// '...' -> '…' (jeda), em dash -> '…' (jeda lembut), '!!'/'??' -> satu
// (jangan teriak); potong maks MAX_TEXT di batas kalimat.
function cleanForSpeech(text) {
  let t = String(text || '');
  t = t.replace(/[*_~`]/g, '');
  t = t.replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu, '');
  t = t.replace(/https?:\/\/\S+/g, '');
  t = t.replace(/@[0-9]{7,18}/g, '');
  t = t.replace(/\.{3,}/g, '…');
  t = t.replace(/\s*[—–]\s*/g, '… ');
  t = t.replace(/!{2,}/g, '!').replace(/\?{2,}/g, '?');
  t = t.replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, '. ').replace(/\n/g, ' ');
  t = t.trim();
  if (t.length > MAX_TEXT) {
    const cut = t.slice(0, MAX_TEXT);
    const lastStop = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '), cut.lastIndexOf('… '));
    t = (lastStop > MAX_TEXT * 0.5 ? cut.slice(0, lastStop + 1) : cut).trim();
  }
  return t;
}

module.exports = {
  name: 'vn',
  aliases: ['voicenote', 'voice', 'suara'],
  description: 'Tanya Claryn, jawabannya dikirim sebagai voice note',
  cleanForSpeech,
  execute: async ({ sock, from, m, text, senderName, senderNumber, isOwner, isGroup, groupName, mentions, quoted, groupMetadata }) => {
    try {
      let question = String(text || '').trim();
      if (!question) question = quotedText(quoted).trim();
      if (!question) {
        return await sock.sendMessage(from, { text: HELP_TEXT }, { quoted: m });
      }

      const name = firstName(senderName);
      // Tanpa balasan konfirmasi — langsung buat VN-nya dan kirim
      // (perintah Mas 2026-11-11 19:18 WIB: super fast, tanpa keterangan).

      let answer;
      try {
        answer = await askClaryn({
          prompt: `${VN_INSTRUCTION}\n\nPertanyaan: ${question}`,
          senderNumber,
          senderName,
          isOwner,
          isGroup,
          groupName,
          from,
          mentions,
          quoted,
          groupMetadata,
          sock,
          m,
        });
      } catch (e) {
        console.error('Error askClaryn (.vn):', e.message);
        return await sock.sendMessage(
          from,
          { text: '⚠️ *Aduh, maaf ya kak!*\nAku sempat gagal mikirin jawabannya, coba tanya lagi ya.' },
          { quoted: m }
        );
      }

      const speech = cleanForSpeech(answer);
      if (!speech) {
        return await sock.sendMessage(
          from,
          { text: '⚠️ *Aduh, maaf ya kak!*\nJawabannya kosong, coba tanya dengan kata lain ya.' },
          { quoted: m }
        );
      }

      const res = enqueue({ from, text: speech, senderName, question });
      if (!res.ok) {
        if (res.reason === 'full') {
          return await sock.sendMessage(
            from,
            { text: `⏳ Antrean VN di chat ini lagi penuh (${MAX_PENDING_PER_CHAT} VN). Tunggu yang sekarang selesai dulu ya, ${name}.` },
            { quoted: m }
          );
        }
        return await sock.sendMessage(
          from,
          { text: '⚠️ *Aduh, maaf ya kak!*\nGagal mengajukan VN, coba lagi ya.' },
          { quoted: m }
        );
      }
    } catch (err) {
      console.error('Error vn command:', err);
      await sock.sendMessage(
        from,
        { text: '⚠️ *Aduh, maaf ya kak!*\nGagal membuat voice note, coba lagi ya.' },
        { quoted: m }
      );
    }
  },
};
