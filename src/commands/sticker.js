const config = require("../../config");
const { downloadMediaMessage } = require("@whiskeysockets/baileys");
const { imageToSticker, videoToSticker } = require("../utils/stickerHelper");
const { sendInteractiveButtons } = require("../utils/buttonHelper");

const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_VIDEO_BYTES = 50 * 1024 * 1024; // 50 MB

// Unduh gambar/video dari URL (maks 10 MB gambar / 50 MB video)
async function downloadUrl(url) {
  const res = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 (Linux; Android 10) ClarynBot/1.0" },
    signal: AbortSignal.timeout(30000),
    redirect: "follow",
  });
  if (!res.ok) throw new Error(`Gagal unduh link (HTTP ${res.status}).`);
  const type = String(res.headers.get("content-type") || "").toLowerCase();
  const len = Number(res.headers.get("content-length") || 0);
  const isVideo = type.startsWith("video/");
  if (len > (isVideo ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES)) {
    throw new Error(`File di link terlalu besar (maks ${isVideo ? "50 MB video" : "10 MB gambar"}).`);
  }
  if (type && !type.startsWith("image/") && !type.startsWith("video/")) {
    throw new Error("Link itu bukan gambar/video (tipe: " + type + ").");
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (!buf.length) throw new Error("File di link kosong.");
  if (isVideo && buf.length > MAX_VIDEO_BYTES) throw new Error("Video di link terlalu besar (maks 50 MB).");
  if (!isVideo && buf.length > MAX_IMAGE_BYTES) throw new Error("Gambar di link terlalu besar (maks 10 MB).");
  return { buffer: buf, isVideo };
}

// Helper untuk unwrap pesan
function unwrap(msg) {
  if (!msg) return null;
  let m = msg;
  if (m.ephemeralMessage?.message) m = m.ephemeralMessage.message;
  if (m.viewOnceMessage?.message) m = m.viewOnceMessage.message;
  if (m.viewOnceMessageV2?.message) m = m.viewOnceMessageV2.message;
  if (m.documentWithCaptionMessage?.message) m = m.documentWithCaptionMessage.message;
  return m;
}

module.exports = {
  name: "sticker",
  aliases: ["s", "stiker", "sgif", "stickergif"],
  description: "Mengubah foto, gambar, atau video/gif pendek menjadi stiker WhatsApp",
  execute: async ({
    sock,
    from,
    m,
    text,
    senderName,
    quoted
  }) => {
    try {
      const realMsg = unwrap(m.message);
      const quotedMsg = quoted ? unwrap(quoted.message) : null;

      // 1. Deteksi sumber media (pesan saat ini atau pesan yang di-quote)
      let mediaMessage = null;
      let isVideo = false;

      if (realMsg) {
        if (realMsg.imageMessage) {
          mediaMessage = { key: m.key, message: realMsg };
          isVideo = false;
        } else if (realMsg.videoMessage) {
          mediaMessage = { key: m.key, message: realMsg };
          isVideo = true;
        } else if (realMsg.documentMessage && (realMsg.documentMessage.mimetype || "").startsWith("image/")) {
          mediaMessage = { key: m.key, message: realMsg };
          isVideo = false;
        }
      }

      if (!mediaMessage && quotedMsg) {
        if (quotedMsg.imageMessage) {
          mediaMessage = {
            key: {
              remoteJid: m.key.remoteJid,
              id: quoted.stanzaId,
              participant: quoted.rawSender
            },
            message: quotedMsg
          };
          isVideo = false;
        } else if (quotedMsg.videoMessage) {
          mediaMessage = {
            key: {
              remoteJid: m.key.remoteJid,
              id: quoted.stanzaId,
              participant: quoted.rawSender
            },
            message: quotedMsg
          };
          isVideo = true;
        } else if (quotedMsg.documentMessage && (quotedMsg.documentMessage.mimetype || "").startsWith("image/")) {
          mediaMessage = {
            key: {
              remoteJid: m.key.remoteJid,
              id: quoted.stanzaId,
              participant: quoted.rawSender
            },
            message: quotedMsg
          };
          isVideo = false;
        }
      }

      // Jika tidak ditemukan media, coba dari link di teks (bukan packname)
      let urlMedia = null;
      if (!mediaMessage) {
        const firstToken = String(text || "").trim().split(/\s+/)[0] || "";
        if (/^https?:\/\//i.test(firstToken)) {
          try {
            urlMedia = await downloadUrl(firstToken);
            isVideo = urlMedia.isVideo;
          } catch (eUrl) {
            throw new Error(eUrl.message || "Gagal mengunduh link.");
          }
        }
      }

      // Jika tidak ditemukan media maupun link
      if (!mediaMessage && !urlMedia) {
        const helpText = `
╔════════════════════════════════════╗
   ✧ ✦  Ｓ Ｔ Ｉ Ｃ Ｋ Ｅ Ｒ  Ｍ Ａ Ｋ Ｅ Ｒ  ✦ ✧
╚════════════════════════════════════╝

⚠️ *Format belum sesuai, kak!*

╭─「 💡 ＣＡＲＡ  ＰＡＫＡＩ 」
│ ⭔ *Kirim Foto Langsung:*
│   Kirim foto dengan caption *${config.prefix}sticker* atau *${config.prefix}s*
│
│ ⭔ *Balas/Quote Foto:*
│   Balas foto/video yang ada dengan teks *${config.prefix}sticker* atau *${config.prefix}s*
│
│ ⭔ *Dari Link:*
│   *${config.prefix}sticker <link gambar/video>*
│
│ ⭔ *Kustom Nama Stiker:*
│   *${config.prefix}sticker NamaPack | NamaAuthor*
│   _(Contoh: ${config.prefix}s Claryn Pack | ${senderName || "Musa"})_
╰───────────────────────────

${config.footer}
`.trim();

        const helpButtons = [
          {
            name: "quick_reply",
            buttonParamsJson: {
              display_text: "🌸 Menu Utama",
              id: `${config.prefix}menu`
            }
          },
          {
            name: "quick_reply",
            buttonParamsJson: {
              display_text: "⏱️ Jadwal Kuliah",
              id: `${config.prefix}jadwal`
            }
          }
        ];

        try {
          return await sendInteractiveButtons(sock, from, {
            title: "🎨 STICKER MAKER CLARYN",
            text: helpText,
            buttons: helpButtons,
            quoted: m
          });
        } catch {
          return await sock.sendMessage(from, { text: helpText }, { quoted: m });
        }
      }

      // Tampilkan status reaksi atau sedang memproses
      try {
        await sock.sendPresenceUpdate("composing", from);
      } catch (e) {}

      // 2. Parse Custom Packname & Author dari teks
      let packname = `${config.botName || "CLARYN"} BOT ✨`;
      let author = senderName ? `${senderName}` : (config.ownerName || "Musa Abdul");

      // Buang token URL dari teks (sudah dipakai sebagai sumber media),
      // sisanya dipakai sebagai nama pack / author.
      const packText = String(text || "")
        .trim()
        .split(/\s+/)
        .filter((t) => !/^https?:\/\//i.test(t))
        .join(" ")
        .trim();
      if (packText.includes("|")) {
        const parts = packText.split("|");
        packname = parts[0].trim() || packname;
        author = parts[1].trim() || author;
      } else if (packText.length > 0) {
        packname = packText;
      }

      // 3. Unduh buffer media (dari WhatsApp atau dari link)
      let buffer = null;
      if (urlMedia) {
        buffer = urlMedia.buffer;
      } else {
        buffer = await downloadMediaMessage(
          mediaMessage,
          "buffer",
          {},
          { reuploadRequest: sock?.updateMediaMessage }
        );
      }

      if (!buffer || buffer.length === 0) {
        throw new Error("Gagal mengunduh file media.");
      }
      if (!isVideo && buffer.length > MAX_IMAGE_BYTES) {
        throw new Error("Gambar terlalu besar (maks 10 MB).");
      }
      if (isVideo && buffer.length > MAX_VIDEO_BYTES) {
        throw new Error("Video terlalu besar (maks 50 MB).");
      }

      // 4. Konversi ke WebP Sticker
      let stickerBuffer = null;
      if (isVideo) {
        stickerBuffer = await videoToSticker(buffer, { packname, author });
      } else {
        stickerBuffer = await imageToSticker(buffer, { packname, author });
      }

      // 5. Kirim sticker ke obrolan
      await sock.sendMessage(
        from,
        { sticker: stickerBuffer },
        { quoted: m }
      );

    } catch (err) {
      console.error("Error sticker command:", err);
      const errMsg = `
⚠️ *Aduh, maaf kak!*
Gagal membuat stiker:
_${err.message || "Terjadi kesalahan saat memproses stiker"}_
`.trim();
      await sock.sendMessage(from, { text: errMsg }, { quoted: m });
    }
  }
};
