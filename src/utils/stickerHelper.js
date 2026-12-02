const fs = require("fs");
const path = require("path");
const os = require("os");
const sharp = require("sharp");
const { exec } = require("child_process");

const config = require("../../config");

/**
 * Menyisipkan metadata EXIF WhatsApp (Pack Name & Author) ke dalam buffer WebP
 */
function addExif(webpBuffer, packname = "CLARYN BOT ✨", author = (config.ownerName || "Musa Abdul")) {
  try {
    const json = {
      "sticker-pack-id": "com.claryn.sticker",
      "sticker-pack-name": packname,
      "sticker-pack-publisher": author,
      "emojis": ["✨", "🌸"]
    };
    const jsonBuf = Buffer.from(JSON.stringify(json), "utf8");
    const exifHeader = Buffer.from([
      0x49, 0x49, 0x2A, 0x00, 0x08, 0x00, 0x00, 0x00,
      0x01, 0x00, 0x41, 0x57, 0x07, 0x00, 0x00, 0x00,
      0x00, 0x00, 0x16, 0x00, 0x00, 0x00
    ]);
    exifHeader.writeUIntLE(jsonBuf.length, 14, 4);
    const exifPayload = Buffer.concat([exifHeader, jsonBuf]);

    const chunkType = webpBuffer.slice(12, 16).toString("ascii");
    if (chunkType === "VP8 " || chunkType === "VP8L") {
      const vp8xHeader = Buffer.from([
        0x56, 0x50, 0x38, 0x58, // 'VP8X'
        0x0A, 0x00, 0x00, 0x00, // length 10
        0x08, 0x00, 0x00, 0x00, // flags: bit 3 = EXIF
        0xFF, 0x01, 0x00,       // width 512
        0xFF, 0x01, 0x00        // height 512
      ]);
      const exifChunkHeader = Buffer.alloc(8);
      exifChunkHeader.write("EXIF", 0);
      exifChunkHeader.writeUInt32LE(exifPayload.length, 4);
      const pad = exifPayload.length % 2 === 1 ? Buffer.alloc(1) : Buffer.alloc(0);
      const exifChunk = Buffer.concat([exifChunkHeader, exifPayload, pad]);

      const fileData = webpBuffer.slice(12);
      const newBody = Buffer.concat([vp8xHeader, exifChunk, fileData]);
      const riffHeader = Buffer.alloc(12);
      riffHeader.write("RIFF", 0);
      riffHeader.writeUInt32LE(newBody.length + 4, 4);
      riffHeader.write("WEBP", 8);
      return Buffer.concat([riffHeader, newBody]);
    } else if (chunkType === "VP8X") {
      // Stiker animasi (misal hasil ffmpeg) sudah memiliki chunk VP8X
      const flags = webpBuffer.readUInt8(20);
      webpBuffer.writeUInt8(flags | 0x08, 20); // Set bit EXIF

      const exifChunkHeader = Buffer.alloc(8);
      exifChunkHeader.write("EXIF", 0);
      exifChunkHeader.writeUInt32LE(exifPayload.length, 4);
      const pad = exifPayload.length % 2 === 1 ? Buffer.alloc(1) : Buffer.alloc(0);
      const exifChunk = Buffer.concat([exifChunkHeader, exifPayload, pad]);

      // Sisipkan chunk EXIF tepat setelah header VP8X (offset 30)
      const vp8xChunk = webpBuffer.slice(12, 30);
      const restOfFile = webpBuffer.slice(30);

      const newBody = Buffer.concat([vp8xChunk, exifChunk, restOfFile]);
      const riffHeader = Buffer.alloc(12);
      riffHeader.write("RIFF", 0);
      riffHeader.writeUInt32LE(newBody.length + 4, 4);
      riffHeader.write("WEBP", 8);
      return Buffer.concat([riffHeader, newBody]);
    }
    return webpBuffer;
  } catch (err) {
    console.error("Gagal menyisipkan EXIF sticker:", err);
    return webpBuffer;
  }
}

/**
 * Konversi gambar statis (JPG, PNG, WEBP) menjadi Sticker WhatsApp 512x512
 */
async function imageToSticker(buffer, { packname = "CLARYN BOT ✨", author = (config.ownerName || "Musa Abdul") } = {}) {
  // Turunkan kualitas bertahap sampai <= 100 KB (batas stiker statis WA).
  // Foto biasa lolos di kualitas 80; fallback hanya untuk gambar yang ramai.
  let webpBuffer = null;
  for (const quality of [80, 60, 40, 25]) {
    webpBuffer = await sharp(buffer)
      .resize(512, 512, {
        fit: "contain",
        background: { r: 0, g: 0, b: 0, alpha: 0 }
      })
      .webp({ quality })
      .toBuffer();
    if (webpBuffer.length <= 100 * 1024) break;
  }

  return addExif(webpBuffer, packname, author);
}

/**
 * Konversi video pendek atau GIF menjadi Animated Sticker WhatsApp.
 * fill=false (default): video dimuat utuh di dalam kanvas 512x512, sisanya
 * padding transparan (WhatsApp menampilkannya sebagai bar hitam di sisi).
 * fill=true: video di-zoom sampai menutupi kanvas lalu di-crop tengah,
 * jadi stiker penuh tanpa bar di sisi (untuk stiker suara).
 */
function videoToSticker(buffer, { packname = "CLARYN BOT ✨", author = (config.ownerName || "Musa Abdul"), fill = false } = {}) {
  return new Promise((resolve, reject) => {
    const tmpDir = os.tmpdir();
    const inputPath = path.join(tmpDir, `stk_in_${Date.now()}_${Math.random().toString(36).substring(7)}.mp4`);
    const outputPath = path.join(tmpDir, `stk_out_${Date.now()}_${Math.random().toString(36).substring(7)}.webp`);

    fs.writeFileSync(inputPath, buffer);

    // FIX 25 Nov 22:59: dua masalah stiker video hitam + suara tidak bisa diputar:
    // 1) Banyak video diawali frame hitam (fade-in); frame pertama WebP adalah
    //    preview stiker di WhatsApp, jadi stiker tampil hitam. Skip 0.3 detik
    //    pertama supaya frame pertama sudah berisi gambar.
    // 2) Stiker animasi WhatsApp maks 500 KB; hasil sebelumnya 544 KB sehingga
    //    ditolak (hitam + "Tidak bisa memutar suara stiker"). Turunkan kualitas
    //    bertahap sampai <= 490 KB.
    // FIX 26 Nov: animasi kini 10 detik (sebelumnya 5 detik) supaya sinkron
    // dengan audio 10 detik. Animasi 10 detik bisa 2x lebih besar — kalau di
    // fps 15 masih > 490 KB di kualitas terendah, ulangi dengan fps 10 lalu
    // fps 8 (frame lebih sedikit = file lebih kecil). Video gelap/ramai
    // seperti spirits butuh fps 8 untuk muat di 490 KB.
    const runCmd = (c) => new Promise((res, rej) => exec(c, (e) => (e ? rej(e) : res())));
    (async () => {
      let webpBuf = null;
      let lastErr = null;
      outer: for (const fps of [15, 10, 8]) {
        const vf = fill
          ? `scale=512:512:force_original_aspect_ratio=increase,crop=512:512,fps=${fps}`
          : `scale=512:512:force_original_aspect_ratio=decrease,fps=${fps},pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000`;
        for (const q of [80, 60, 40, 25]) {
          const cmd = `ffmpeg -y -ss 0.3 -i "${inputPath}" -t 10 -vf "${vf}" -c:v libwebp -loop 0 -preset default -quality ${q} -an "${outputPath}"`;
          try {
            await runCmd(cmd);
            if (fs.existsSync(outputPath)) {
              const b = fs.readFileSync(outputPath);
              webpBuf = b;
              if (b.length <= 490 * 1024) break outer;
            }
          } catch (e) {
            lastErr = e;
          }
        }
      }
      try {
        if (fs.existsSync(inputPath)) fs.unlinkSync(inputPath);
      } catch (e) {}
      try {
        if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath);
      } catch (e) {}
      if (!webpBuf) {
        return reject(lastErr || new Error("File stiker animasi tidak berhasil dibuat."));
      }
      try {
        const finalSticker = addExif(webpBuf, packname, author);
        resolve(finalSticker);
      } catch (e) {
        reject(e);
      }
    })();
  });
}

/**
 * Membuat Sticker Teks / Meme Kustom secara instan menggunakan SVG & Sharp
 */
async function textToSticker(text, { theme = "cute", packname = "CLARYN BOT ✨", author = (config.ownerName || "Musa Abdul") } = {}) {
  const themes = {
    cute: { bg: "#ffe5ec", border: "#ff758f", text: "#590d22", sub: "#c9184a", badge: "🌸 CLARYN" },
    savage: { bg: "#1f1f1f", border: "#e63946", text: "#ffffff", sub: "#ffb703", badge: "🔥 SAVAGE" },
    funny: { bg: "#fff3b0", border: "#e09f3e", text: "#332211", sub: "#9e2a2b", badge: "😂 WKWK" },
    cool: { bg: "#0d1b2a", border: "#415a77", text: "#e0e1dd", sub: "#778da9", badge: "⚡ GACOR" },
    tired: { bg: "#22223b", border: "#4a4e69", text: "#f2e9e4", sub: "#9a8c98", badge: "☕ MAGER" }
  };
  const t = themes[theme] || themes.cute;
  const rawText = String(text || "").trim();

  // Escape XML entities
  const safeText = rawText
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");

  let fontSize = 38;
  if (safeText.length > 25) fontSize = 28;
  if (safeText.length > 45) fontSize = 22;

  const words = safeText.split(" ");
  let line1 = "";
  let line2 = "";
  if (words.length > 3 && safeText.length > 18) {
    const mid = Math.ceil(words.length / 2);
    line1 = words.slice(0, mid).join(" ");
    line2 = words.slice(mid).join(" ");
  } else {
    line1 = safeText;
  }

  const textNodes = line2
    ? `<text x="50%" y="42%" font-family="Arial, sans-serif" font-size="${fontSize}" font-weight="bold" fill="${t.text}" text-anchor="middle" dominant-baseline="middle">${line1}</text>
       <text x="50%" y="54%" font-family="Arial, sans-serif" font-size="${fontSize}" font-weight="bold" fill="${t.text}" text-anchor="middle" dominant-baseline="middle">${line2}</text>`
    : `<text x="50%" y="48%" font-family="Arial, sans-serif" font-size="${fontSize}" font-weight="bold" fill="${t.text}" text-anchor="middle" dominant-baseline="middle">${line1}</text>`;

  const svg = `
    <svg width="512" height="512" viewBox="0 0 512 512" xmlns="http://www.w3.org/2000/svg">
      <rect x="20" y="20" width="472" height="472" rx="44" fill="${t.bg}" stroke="${t.border}" stroke-width="14"/>
      <rect x="156" y="44" width="200" height="42" rx="21" fill="${t.border}"/>
      <text x="50%" y="71" font-family="Arial, sans-serif" font-size="16" font-weight="bold" fill="#ffffff" text-anchor="middle">${t.badge}</text>
      ${textNodes}
      <text x="50%" y="430" font-family="Arial, sans-serif" font-size="20" font-weight="bold" fill="${t.sub}" text-anchor="middle">✨ Gunadarma 2IA13 ✨</text>
    </svg>
  `;

  const webpBuffer = await sharp(Buffer.from(svg))
    .webp({ quality: 90 })
    .toBuffer();

  return addExif(webpBuffer, packname, author);
}

module.exports = {
  addExif,
  imageToSticker,
  videoToSticker,
  textToSticker
};
