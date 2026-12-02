'use strict';
// Perintah .peek — reveal foto/video sekali-lihat jadi permanen (OWNER ONLY,
// cuma Mas — "gue doang").
//
// Dua tujuan reveal:
//   .peek            — balas foto/video sekali-lihat -> ke DM owner (default)
//   .peek grup       — balas foto/video sekali-lihat -> langsung di chat ini
//   .peek dest grup / .peek dest pribadi — ganti tujuan DEFAULT
//   .peek auto on    — auto-simpan semua sekali-lihat (SELALU ke DM owner,
//                      tidak pernah otomatis ke grup)
//   .peek auto off   — matikan auto-simpan
//   .peek auto       — lihat status auto-simpan
//   .peek list       — daftar sekali-lihat yang tersimpan (24 jam terakhir)
//
// Cache: src/database/viewonce-cache/ (24 jam, maks 100 file), diisi hook
// pasif peekHook tiap ada sekali-lihat masuk.
const cache = require('../utils/viewOnceCache');
const peekHook = require('../utils/peekHook');
const { downloadMediaBuffer } = require('../utils/mediaHelper');

const HELP_TEXT = `
╔════════════════════════════════════╗
   ✧ ✦  👁️  Ｐ Ｅ Ｅ Ｋ  ✦ ✧
╚════════════════════════════════════╝

👁️ *Foto sekali-lihat jadi permanen*

╭─「 💡 ＣＡＲＡ  ＰＡＫＡＩ 」
│ ⭔ Reveal ke chat pribadi (default):
│   *.peek*
│   (balas foto/video sekali-lihat)
│
│ ⭔ Reveal langsung di grup ini:
│   *.peek grup*
│   (balas foto/video sekali-lihat)
│
│ ⭔ Ganti tujuan default:
│   *.peek dest grup*
│   *.peek dest pribadi*
│
│ ⭔ Auto-simpan semua yang masuk:
│   *.peek auto on* / *.peek auto off*
│   (auto selalu ke chat pribadi)
│
│ ⭔ Lihat yang tersimpan:
│   *.peek list*
╰───────────────────────────
• Owner only — cuma Mas yang bisa pakai.
• Foto yang masuk saat bot mati / lebih dari 24 jam lalu tidak bisa di-reveal.
• Kalau WhatsApp tidak mengirim isinya ke bot, .peek akan memberi tahu.
`.trim();

function unwrap(msg) {
  if (!msg) return null;
  let m = msg;
  if (m.ephemeralMessage?.message) m = m.ephemeralMessage.message;
  if (m.viewOnceMessage?.message) m = m.viewOnceMessage.message;
  if (m.viewOnceMessageV2?.message) m = m.viewOnceMessageV2.message;
  if (m.viewOnceMessageV2Extension?.message) m = m.viewOnceMessageV2Extension.message;
  if (m.documentWithCaptionMessage?.message) m = m.documentWithCaptionMessage.message;
  return m;
}

// Coba download langsung dari pesan yang di-quote. Biasanya GAGAL untuk
// view-once karena WhatsApp menghapus media key dari salinan quote —
// cache-lah jalan utamanya. Tetap dicoba: kadang key-nya masih ada, dan
// buat foto biasa (bukan sekali-lihat) ini selalu jalan.
async function tryDirectDownload({ sock, from, quoted }) {
  try {
    if (!quoted || !quoted.message) return null;
    const inner = unwrap(quoted.message);
    const media = peekHook.pickMedia(inner);
    if (!media) return null;
    const buffer = await downloadMediaBuffer(
      {
        key: { remoteJid: from, id: quoted.stanzaId, participant: quoted.rawSender },
        message: inner,
      },
      sock
    );
    if (!buffer || !buffer.length) return null;
    return { kind: media.kind, buffer, mimetype: media.mimetype, caption: media.caption || '', fileName: media.fileName || '' };
  } catch (e) {
    return null;
  }
}

function ageText(ts) {
  const s = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (s < 60) return `${s} dtk lalu`;
  if (s < 3600) return `${Math.floor(s / 60)} mnt lalu`;
  return `${Math.floor(s / 3600)} jam lalu`;
}

module.exports = {
  name: 'peek',
  aliases: ['vv', 'reveal'],
  description: 'Reveal foto/video sekali-lihat jadi permanen (owner only)',
  execute: async ({ sock, from, m, isOwner, quoted, args }) => {
    try {
      if (!isOwner) {
        return await sock.sendMessage(from, { text: '👁️ Fitur ini khusus owner ya.' }, { quoted: m });
      }

      const sub = String((args && args[0]) || '').toLowerCase();

      // --- .peek dest grup/pribadi ---
      if (sub === 'dest') {
        const mode = String((args && args[1]) || '').toLowerCase();
        if (mode === 'grup' || mode === 'group' || mode === 'sini' || mode === 'disini') {
          peekHook.setDest('same');
          return await sock.sendMessage(from, { text: '✅ *Tujuan reveal default: GRUP.*\n\n`.peek` sekarang mengirim foto permanen langsung di chat ini. Balik ke chat pribadi: *.peek dest pribadi*.' }, { quoted: m });
        }
        if (mode === 'pribadi' || mode === 'dm' || mode === 'private') {
          peekHook.setDest('dm');
          return await sock.sendMessage(from, { text: '✅ *Tujuan reveal default: CHAT PRIBADI.*\n\n`.peek` sekarang mengirim foto permanen ke chat pribadi. Reveal sekali di grup: *.peek grup*.' }, { quoted: m });
        }
        const dest = peekHook.getDest();
        return await sock.sendMessage(from, { text: `👁️ *Tujuan reveal default:* ${dest === 'same' ? 'GRUP (chat ini)' : 'CHAT PRIBADI'}\n\nGanti: *.peek dest grup* / *.peek dest pribadi*` }, { quoted: m });
      }

      // --- .peek auto on/off/status ---
      if (sub === 'auto') {
        const mode = String((args && args[1]) || '').toLowerCase();
        if (mode === 'on') {
          peekHook.setAutoState(true);
          return await sock.sendMessage(from, { text: '✅ *Auto-simpan sekali-lihat NYALA.*\n\nSemua foto/video sekali-lihat yang masuk bakal aku terusin sebagai media permanen ke chat pribadi. (Auto selalu ke chat pribadi — tidak pernah otomatis ke grup.)' }, { quoted: m });
        }
        if (mode === 'off') {
          peekHook.setAutoState(false);
          return await sock.sendMessage(from, { text: '✅ *Auto-simpan sekali-lihat MATI.*\n\nSekali-lihat yang masuk tetap tersimpan di cache 24 jam — reveal manual pakai *.peek* (balas fotonya).' }, { quoted: m });
        }
        const items = cache.list();
        return await sock.sendMessage(from, { text: `👁️ *Auto-simpan:* ${peekHook.getAutoState() ? 'NYALA ✅' : 'MATI ❌'}\n📦 *Cache:* ${items.length} item tersimpan (24 jam terakhir).\n\nNyalakan: *.peek auto on*\nMatikan: *.peek auto off*` }, { quoted: m });
      }

      // --- .peek list ---
      if (sub === 'list') {
        const items = cache.list();
        if (!items.length) {
          return await sock.sendMessage(from, { text: '👁️ Belum ada foto/video sekali-lihat tersimpan (24 jam terakhir).\n\nKirim foto sekali-lihat ke bot, lalu balas dengan *.peek*.' }, { quoted: m });
        }
        const lines = items.slice(0, 10).map((it) => `• ${it.kind} dari ${it.sender || '?'} — ${ageText(it.createdAt || Date.now())}`);
        return await sock.sendMessage(from, { text: `👁️ *Sekali-lihat tersimpan (${items.length}):*\n\n${lines.join('\n')}\n\nBalas fotonya dengan *.peek* untuk dijadikan permanen.` }, { quoted: m });
      }

      // --- .peek / .peek grup (reveal, balas pesan) ---
      if (!quoted || !quoted.stanzaId) {
        return await sock.sendMessage(from, { text: HELP_TEXT }, { quoted: m });
      }

      // Tujuan reveal: one-shot .peek grup, atau default dari setting.
      const oneShotSame = sub === 'grup' || sub === 'group' || sub === 'sini' || sub === 'disini';
      const dest = oneShotSame ? 'same' : peekHook.getDest();
      const target = dest === 'same' ? from : peekHook.ownerJid();
      const confirmText = dest === 'same'
        ? '✅ Sudah aku kirim di chat ini — fotonya sekarang permanen.'
        : '✅ Sudah aku kirim ke chat pribadi — fotonya sekarang permanen.';

      const sender = (quoted && quoted.senderNumber) || '';

      // 1. Cache dulu (jalan utama).
      const hit = cache.get(quoted.stanzaId);
      if (hit) {
        const payload = peekHook.sendPayload(hit.meta.kind, hit.buffer, { ...hit.meta, sender: sender || hit.meta.sender });
        if (!payload) {
          return await sock.sendMessage(from, { text: '👁️ Media ini tidak bisa dijadikan permanen (jenis tidak didukung).' }, { quoted: m });
        }
        await sock.sendMessage(target, payload);
        return await sock.sendMessage(from, { text: confirmText }, { quoted: m });
      }

      // 2. Cache kosong: coba download langsung dari quote.
      const direct = await tryDirectDownload({ sock, from, quoted });
      if (direct) {
        cache.save(quoted.stanzaId, direct.buffer, {
          from,
          sender: sender || '',
          kind: direct.kind,
          mimetype: direct.mimetype,
          caption: direct.caption || '',
          fileName: direct.fileName || '',
          createdAt: Date.now(),
        });
        const payload = peekHook.sendPayload(direct.kind, direct.buffer, { ...direct, sender: sender || '' });
        if (payload) await sock.sendMessage(target, payload);
        return await sock.sendMessage(from, { text: confirmText }, { quoted: m });
      }

      // 3. Gagal: jelaskan apa adanya.
      return await sock.sendMessage(from, {
        text: '👁️ *Gagal mengambil medianya.*\n\nKemungkinan penyebabnya:\n• Foto itu masuk saat bot mati / lebih dari 24 jam lalu (tidak sempat tersimpan).\n• WhatsApp tidak mengirim isi sekali-lihat ke bot — bot nyambung sebagai perangkat web, dan isi sekali-lihat cuma dikirim ke HP.\n\nSolusi: minta pengirim kirim ulang sebagai foto biasa, atau balas fotonya dengan *.peek* selagi bot online.',
      }, { quoted: m });
    } catch (e) {
      console.error('Error .peek:', e.message);
      return await sock.sendMessage(from, { text: '👁️ Gagal reveal — coba lagi sebentar lagi ya.' }, { quoted: m });
    }
  },
};
