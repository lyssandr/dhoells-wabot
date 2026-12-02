const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { execFile } = require("child_process");
const config = require("../../config");
const {
  downloadMediaMessage,
  prepareWAMessageMedia,
  generateWAMessageFromContent,
  normalizeMessageContent,
  getMediaKeys
} = require("@whiskeysockets/baileys");

const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_VIDEO_BYTES = 50 * 1024 * 1024; // 50 MB
const MAX_AUDIO_BYTES = 25 * 1024 * 1024; // 25 MB
// Batas durasi audio stiker suara (26 Nov: dinaikkan atas perintah Mas —
// sebelumnya statis 10 detik, animasi 5 detik, jadi terasa pendek/looping).
// Statis 30 detik (batas UI WA sendiri 10 detik, tapi protokol tidak
// memaksa; kalau klien memotong di 10 detik pun tetap dapat 10 detik penuh).
// Animasi 10 detik (batas durasi stiker animasi WA).
const MAX_AUDIO_SECONDS_STATIC = 30;
const MAX_AUDIO_SECONDS_ANIMATED = 10;

function run(cmd, args, timeoutMs = 60000) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: timeoutMs }, (err, stdout, stderr) => {
      if (err) return reject(new Error(cmd + " gagal: " + String((stderr || err.message || "")).trim().slice(-600)));
      resolve({ stdout: String(stdout || ""), stderr: String(stderr || "") });
    });
  });
}

function tmpPath(prefix, ext) {
  return path.join(os.tmpdir(), prefix + "_" + Date.now() + "_" + Math.random().toString(36).substring(2, 8) + ext);
}

function audioExt(mimetype) {
  const mt = String(mimetype || "").toLowerCase();
  if (mt.includes("ogg") || mt.includes("opus")) return ".ogg";
  if (mt.includes("mpeg") || mt.includes("mp3")) return ".mp3";
  if (mt.includes("mp4") || mt.includes("m4a") || mt.includes("aac")) return ".m4a";
  if (mt.includes("wav")) return ".wav";
  if (mt.includes("webm")) return ".webm";
  return ".ogg";
}

function videoExt(mimetype) {
  const mt = String(mimetype || "").toLowerCase();
  if (mt.includes("webm")) return ".webm";
  if (mt.includes("quicktime") || mt.includes("mov")) return ".mov";
  if (mt.includes("3gpp")) return ".3gp";
  return ".mp4";
}

const STREAMING_SIDECAR_CHUNK = 64 * 1024;

// Sidecar streaming untuk audio (algoritma whatsmeow makeStreamingSidecar):
// file terunggah = ciphertext AES-256-CBC + MAC 10 byte, lalu tiap segmen
// 64KB di-HMAC-SHA256(macKey, blokSebelumnya + segmen) dipotong 10 byte.
// Kembalikan Buffer sidecar, atau null kalau verifikasi gagal.
async function buildAudioStreamingSidecar(plaintextBuffer, audioMessage) {
  if (!audioMessage || !audioMessage.mediaKey || !audioMessage.fileEncSha256) return null;
  const { iv, cipherKey, macKey } = await getMediaKeys(audioMessage.mediaKey, "audio");
  const ivBuf = Buffer.from(iv);
  const cipherKeyBuf = Buffer.from(cipherKey);
  const macKeyBuf = Buffer.from(macKey);
  const cipher = crypto.createCipheriv("aes-256-cbc", cipherKeyBuf, ivBuf);
  const ciphertext = Buffer.concat([cipher.update(plaintextBuffer), cipher.final()]);
  const mac10 = crypto.createHmac("sha256", macKeyBuf).update(Buffer.concat([ivBuf, ciphertext])).digest().subarray(0, 10);
  const uploadedContent = Buffer.concat([ciphertext, mac10]);
  const encHash = crypto.createHash("sha256").update(uploadedContent).digest();
  if (!encHash.equals(Buffer.from(audioMessage.fileEncSha256))) return null; // verifikasi gagal, jangan pasang sidecar yang salah
  const parts = [];
  let prev = ivBuf;
  for (let off = 0; off < uploadedContent.length; off += STREAMING_SIDECAR_CHUNK) {
    const chunk = uploadedContent.subarray(off, off + STREAMING_SIDECAR_CHUNK);
    const mac = crypto.createHmac("sha256", macKeyBuf).update(Buffer.concat([prev, chunk])).digest();
    parts.push(mac.subarray(0, 10));
    prev = chunk.subarray(chunk.length - 16);
  }
  return Buffer.concat(parts);
}

// Gambar/stiker/video -> sumber gambar. Audio/vn -> sumber audio.
// Kembalikan { kind: 'image'|'video'|'sticker'|'audio', media, isVideo } atau null.
function detectSource(unwrapped) {
  if (!unwrapped) return null;
  if (unwrapped.imageMessage) return { kind: "image", media: unwrapped.imageMessage };
  if (unwrapped.videoMessage) return { kind: "video", media: unwrapped.videoMessage };
  if (unwrapped.stickerMessage) return { kind: "sticker", media: unwrapped.stickerMessage };
  if (unwrapped.audioMessage) return { kind: "audio", media: unwrapped.audioMessage };
  if (unwrapped.documentMessage) {
    const mt = String(unwrapped.documentMessage.mimetype || "");
    if (mt.startsWith("image/")) return { kind: "image", media: unwrapped.documentMessage };
    if (mt.startsWith("audio/")) return { kind: "audio", media: unwrapped.documentMessage };
  }
  return null;
}

function buildMediaMessage(m, quoted, unwrapped, isQuoted) {
  if (!isQuoted) return { key: m.key, message: unwrapped };
  return {
    key: {
      remoteJid: m.key.remoteJid,
      id: quoted.stanzaId,
      participant: quoted.rawSender
    },
    message: unwrapped
  };
}

module.exports = {
  name: "stikersuara",
  aliases: ["ssuara", "stickersuara"],
  description: "Mengirim stiker bersuara (gambar/video + audio, maks 30 detik statis / 10 detik animasi). Video bisa pakai suaranya sendiri. Owner saja (v1).",
  execute: async ({ sock, from, m, text, senderName, isOwner, quoted }) => {
    const tmpFiles = [];
    try {
      if (!isOwner) {
        return await sock.sendMessage(from, { text: "Perintah ini khusus owner dulu, kak (v1 eksperimental)." }, { quoted: m });
      }

      const upload = sock.waUploadToServer;
      if (typeof upload !== "function") {
        throw new Error("Fungsi upload media tidak tersedia di koneksi ini.");
      }

      const realMsg = normalizeMessageContent(m.message) || {};
      const quotedMsg = quoted ? (normalizeMessageContent(quoted.message) || {}) : null;

      const selfSrc = detectSource(realMsg);
      const quotedSrc = detectSource(quotedMsg);

      // Terima dua arah: gambar di pesan ini + audio di quote, atau sebaliknya.
      let imageSrc = null;
      let audioSrc = null;
      let imageFromQuoted = false;
      let audioFromQuoted = false;

      if (selfSrc && (selfSrc.kind === "image" || selfSrc.kind === "video" || selfSrc.kind === "sticker")) imageSrc = selfSrc;
      if (selfSrc && selfSrc.kind === "audio") audioSrc = selfSrc;
      if (quotedSrc && (quotedSrc.kind === "image" || quotedSrc.kind === "video" || quotedSrc.kind === "sticker") && !imageSrc) {
        imageSrc = quotedSrc;
        imageFromQuoted = true;
      }
      if (quotedSrc && quotedSrc.kind === "audio" && !audioSrc) {
        audioSrc = quotedSrc;
        audioFromQuoted = true;
      }

      // Video bisa jadi sumber audio sendiri: kalau tidak ada audio terpisah,
      // pakai trek suara video (video yang jadi stiker, atau video di sisi lain).
      let audioFromVideo = false;
      let audioVideoSrc = null;
      if (!audioSrc) {
        if (imageSrc && imageSrc.kind === "video") {
          audioVideoSrc = imageSrc;
          audioFromVideo = true;
        } else {
          const otherSrc = imageFromQuoted ? selfSrc : quotedSrc;
          if (otherSrc && otherSrc.kind === "video") {
            audioVideoSrc = otherSrc;
            audioFromVideo = true;
          }
        }
      }

      if (!imageSrc || (!audioSrc && !audioFromVideo)) {
        const helpText = `
*STIKER SUARA* (v1, owner saja)

Cara pakai, pilih salah satu:
1. Kirim *video* dengan caption *${config.prefix}stikersuara* (tanpa balas apa pun) — jadi stiker animasi + suara asli video (10 detik pertama)
2. Kirim *gambar* dengan caption *${config.prefix}stikersuara* sambil *membalas audio / voice note*
3. Kirim *audio / voice note* dengan caption *${config.prefix}stikersuara* sambil *membalas gambar / stiker / video*
4. Balas *stiker* dengan audio yang sama seperti cara 2

Aturan:
- Stiker statis: audio maks *30 detik* (dipotong otomatis)
- Stiker animasi (video): audio maks *10 detik*, animasi juga dipotong 10 detik
- Audio: voice note, mp3, m4a, ogg, wav (maks 25 MB)
- Gambar: maks 10 MB, video maks 50 MB
`.trim();
        return await sock.sendMessage(from, { text: helpText }, { quoted: m });
      }

      try {
        await sock.sendPresenceUpdate("composing", from);
      } catch (e) {}

      // 1. Unduh gambar + audio (audio bisa dari video itu sendiri)
      const imageMediaMsg = buildMediaMessage(m, quoted, imageFromQuoted ? quotedMsg : realMsg, imageFromQuoted);
      const audioMediaMsg = audioSrc ? buildMediaMessage(m, quoted, audioFromQuoted ? quotedMsg : realMsg, audioFromQuoted) : null;

      const imageBuffer = await downloadMediaMessage(imageMediaMsg, "buffer", {}, { reuploadRequest: sock?.updateMediaMessage });
      if (!imageBuffer || !imageBuffer.length) throw new Error("Gagal mengunduh gambar.");
      if (imageSrc.kind === "video" && imageBuffer.length > MAX_VIDEO_BYTES) throw new Error("Video terlalu besar (maks 50 MB).");
      if (imageSrc.kind !== "video" && imageBuffer.length > MAX_IMAGE_BYTES) throw new Error("Gambar terlalu besar (maks 10 MB).");

      let audioBuffer = null;
      if (audioSrc) {
        audioBuffer = await downloadMediaMessage(audioMediaMsg, "buffer", {}, { reuploadRequest: sock?.updateMediaMessage });
        if (!audioBuffer || !audioBuffer.length) throw new Error("Gagal mengunduh audio.");
        if (audioBuffer.length > MAX_AUDIO_BYTES) throw new Error("Audio terlalu besar (maks 25 MB).");
      } else if (audioFromVideo) {
        if (audioVideoSrc === imageSrc) {
          audioBuffer = imageBuffer; // pakai buffer video yang sama
        } else {
          const audioVideoFromQuoted = audioVideoSrc === quotedSrc;
          const audioVideoMsg = buildMediaMessage(m, quoted, audioVideoFromQuoted ? quotedMsg : realMsg, audioVideoFromQuoted);
          audioBuffer = await downloadMediaMessage(audioVideoMsg, "buffer", {}, { reuploadRequest: sock?.updateMediaMessage });
          if (!audioBuffer || !audioBuffer.length) throw new Error("Gagal mengunduh video.");
          if (audioBuffer.length > MAX_VIDEO_BYTES) throw new Error("Video terlalu besar (maks 50 MB).");
        }
      }

      const isAnimated = imageSrc.kind === "video" || (imageSrc.kind === "sticker" && !!imageSrc.media.isAnimated);
      const maxSeconds = isAnimated ? MAX_AUDIO_SECONDS_ANIMATED : MAX_AUDIO_SECONDS_STATIC;

      // 2. Gambar -> WebP stiker 512x512 (stiker asli dipakai apa adanya)
      let stickerBuffer;
      if (imageSrc.kind === "sticker") {
        stickerBuffer = imageBuffer;
      } else if (imageSrc.kind === "video") {
        const { videoToSticker } = require("../utils/stickerHelper");
        let videoBuffer = imageBuffer;
        if (isAnimated) {
          // Samakan durasi animasi dengan audio (maks 10 detik). Re-encode
          // (bukan -c copy) supaya file hasil selalu bersih: mulai dari
          // keyframe, timestamp rapi, format standar. Stream-copy rawan
          // menghasilkan frame hitam untuk video tertentu.
          try {
            const vExt = videoExt(imageSrc.media.mimetype);
            const vIn = tmpPath("ss_vin", vExt);
            const vOut = tmpPath("ss_vout", ".mp4");
            tmpFiles.push(vIn, vOut);
            fs.writeFileSync(vIn, imageBuffer);
            await run("ffmpeg", ["-y", "-i", vIn, "-t", "10", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-an", vOut]);
            if (fs.existsSync(vOut) && fs.statSync(vOut).size) videoBuffer = fs.readFileSync(vOut);
          } catch (e) {}
        }
        // fill: stiker penuh tanpa bar hitam di sisi (video di-zoom + crop tengah)
        stickerBuffer = await videoToSticker(videoBuffer, {
          packname: (config.botName || "CLARYN") + " BOT",
          author: senderName || (config.ownerName || "Musa Abdul"),
          fill: true
        });
      } else {
        const { imageToSticker } = require("../utils/stickerHelper");
        stickerBuffer = await imageToSticker(imageBuffer, {
          packname: (config.botName || "CLARYN") + " BOT",
          author: senderName || (config.ownerName || "Musa Abdul")
        });
      }
      if (!stickerBuffer || !stickerBuffer.length) throw new Error("Gagal membuat stiker.");

      // DEBUG sementara: simpan video sumber + stiker hasil untuk video,
      // supaya bisa direproduksi kalau stiker keluar hitam. Hapus nanti.
      if (imageSrc.kind === "video") {
        try {
          const dbgDir = path.join(__dirname, "..", "..", "logs", "stikersuara-debug");
          fs.mkdirSync(dbgDir, { recursive: true });
          const ts = new Date().toISOString().replace(/[:.]/g, "-");
          fs.writeFileSync(path.join(dbgDir, ts + "-src" + videoExt(imageSrc.media.mimetype)), imageBuffer);
          fs.writeFileSync(path.join(dbgDir, ts + "-sticker.webp"), stickerBuffer);
        } catch (e) {}
      }

      // 3. Audio -> Opus Ogg 48kHz mono, dipotong ke maks durasi (bisa dari trek suara video)
      const audioInExt = audioFromVideo ? videoExt((audioVideoSrc && audioVideoSrc.media && audioVideoSrc.media.mimetype) || "") : audioExt(audioSrc.media.mimetype);
      const audioIn = tmpPath("ss_in", audioInExt);
      const audioOut = tmpPath("ss_out", ".ogg");
      tmpFiles.push(audioIn, audioOut);
      fs.writeFileSync(audioIn, audioBuffer);
      try {
        // FIX 25 Nov 22:59: samakan dengan videoToSticker yang skip 0.3 detik
        // pertama (hindari frame hitam); audio dari video ikut di-skip 0.3 detik
        // supaya audio dan animasi tetap sinkron. Audio terpisah (voice note)
        // tidak di-skip.
        const audioArgs = ["-y"];
        if (audioFromVideo) audioArgs.push("-ss", "0.3");
        audioArgs.push("-i", audioIn, "-t", String(maxSeconds), "-map", "0:a:0", "-c:a", "libopus", "-b:a", "64k", "-ar", "48000", "-ac", "1", "-vn", audioOut);
        await run("ffmpeg", audioArgs);
      } catch (e) {
        const msg = String((e && e.message) || "");
        if (/matches no streams|does not contain any stream/i.test(msg)) {
          throw new Error("Video ini tidak ada trek suaranya. Kirim ulang sambil membalas voice note, atau pakai video yang ada suaranya.");
        }
        throw e;
      }
      if (!fs.existsSync(audioOut) || !fs.statSync(audioOut).size) throw new Error("Gagal mengolah audio (pastikan ada trek suaranya).");
      const opusBuffer = fs.readFileSync(audioOut);

      let audioSeconds = maxSeconds;
      try {
        const probe = await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", audioOut]);
        const dur = parseFloat(String(probe.stdout || "").trim());
        if (Number.isFinite(dur) && dur > 0) audioSeconds = Math.max(1, Math.min(maxSeconds, Math.round(dur)));
      } catch (e) {}

      // 4. Upload gambar + audio secara terpisah (jalur media normal Baileys)
      const { stickerMessage } = await prepareWAMessageMedia({ sticker: stickerBuffer }, { upload });
      const { audioMessage } = await prepareWAMessageMedia({ audio: opusBuffer, seconds: audioSeconds }, { upload });
      if (!stickerMessage || !audioMessage) throw new Error("Gagal mengunggah media stiker suara.");

      // 4b. Streaming sidecar: stiker asli WhatsApp menyertakan sidecar di
      // audioMessage (dipakai pemutar streaming); tanpa ini klien menolak
      // memutar suara ("Tidak bisa memutar suara stiker").
      try {
        const sidecar = await buildAudioStreamingSidecar(opusBuffer, audioMessage);
        if (sidecar) audioMessage.streamingSidecar = sidecar;
      } catch (e) {
        console.error("stikersuara: gagal membuat streamingSidecar, lanjut tanpa sidecar:", (e && e.message) || e);
      }

      stickerMessage.mimetype = "image/webp";
      stickerMessage.height = 512;
      stickerMessage.width = 512;
      stickerMessage.isAnimated = !!isAnimated;
      stickerMessage.stickerSentTs = Date.now();
      stickerMessage.audioMessage = audioMessage;

      // 4c. ContextInfo: stiker suara asli WhatsApp menyertakan contextInfo
      // (field 17) di StickerMessage DAN AudioMessage; ini satu-satunya
      // field yang masih kurang dari dump asli.
      if (!stickerMessage.contextInfo) stickerMessage.contextInfo = {};
      if (!audioMessage.contextInfo) audioMessage.contextInfo = {};

      // 5. Rakit pesan bersarang dan kirim
      const content = { audioStickerMessage: { message: { stickerMessage } } };
      const waMsg = await generateWAMessageFromContent(from, content, { userJid: sock.user.id });
      await sock.relayMessage(from, waMsg.message, { messageId: waMsg.key.id });
    } catch (err) {
      console.error("Error stikersuara command:", err);
      const errMsg = `
Gagal membuat stiker suara:
_${err.message || "Terjadi kesalahan saat memproses"}_
`.trim();
      try {
        await sock.sendMessage(from, { text: errMsg }, { quoted: m });
      } catch (e) {}
    } finally {
      for (const f of tmpFiles) {
        try {
          if (fs.existsSync(f)) fs.unlinkSync(f);
        } catch (e) {}
      }
    }
  }
};
