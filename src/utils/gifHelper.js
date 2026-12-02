'use strict';
// Helper GIF WhatsApp: video (mp4/webm/mov) atau stiker animasi WebP -> MP4.
//
// PENTING — kenapa outputnya MP4, bukan GIF mentah:
// WhatsApp hanya memutar "GIF" sebagai video MP4 (H.264) dengan
// gifPlayback:true. Mengirim file GIF mentah (GIF89a) sebagai `video`
// membuat WhatsApp gagal memutarnya: "Video ini tidak tersedia karena ada
// masalah dengan file video." (bug .togif 2026-11-11 10:51 WIB).
// Jadi SEMUA jalur di sini menghasilkan MP4 H.264 yang valid.
// - Video: ffmpeg langsung -> MP4 (H.264, yuv420p, tanpa audio).
// - WebP animasi: sharp dulu (decoder webp bawaan ffmpeg gagal untuk webp
//   animasi hasil libwebp — "Decode error rate exceeds maximum"), hasilnya
//   GIF sementara, lalu ffmpeg GIF -> MP4 (ffmpeg bisa decode GIF).
// Output: max 480px lebar, max 10 detik, tanpa audio, moov di depan
// (faststart) supaya langsung bisa diputar WhatsApp.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const sharp = require('sharp');

function runFfmpeg(args, timeoutMs = 60000) {
  return new Promise((resolve, reject) => {
    execFile('ffmpeg', args, { timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024 }, (err, _stdout, stderr) => {
      if (err) {
        const tail = String(stderr || err.message || '').slice(-300);
        return reject(new Error(`ffmpeg gagal: ${tail}`));
      }
      resolve();
    });
  });
}

function sniffExt(buffer) {
  if (!buffer || buffer.length < 12) return 'bin';
  if (buffer.slice(0, 4).toString() === 'RIFF' && buffer.slice(8, 12).toString() === 'WEBP') return 'webp';
  if (buffer.slice(4, 8).toString() === 'ftyp') return 'mp4';
  if (buffer[0] === 0x1a && buffer[1] === 0x45 && buffer[2] === 0xdf && buffer[3] === 0xa3) return 'webm';
  if (buffer.slice(0, 6).toString() === 'GIF89a' || buffer.slice(0, 6).toString() === 'GIF87a') return 'gif';
  return 'bin';
}

function tmpPath(prefix, ext) {
  return path.join(os.tmpdir(), `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`);
}

// WebP animasi (atau GIF) -> GIF via sharp, mempertahankan delay tiap frame.
// (Langkah perantara: GIF ini lalu diubah lagi ke MP4 oleh gifToMp4.)
async function imageToGif(buffer, { maxWidth = 480, maxSec = 10, maxBytes = 16 * 1024 * 1024 } = {}) {
  const meta = await sharp(buffer, { pages: -1 }).metadata();
  if (!meta.pages || meta.pages < 1) throw new Error('Stiker animasi tidak bisa dibaca.');
  const delays = Array.isArray(meta.delay)
    ? meta.delay
    : (typeof meta.delay === 'number' ? [meta.delay] : []);
  const avgDelay = delays.length
    ? delays.reduce((a, b) => a + b, 0) / delays.length
    : 100;
  // Batasi durasi output ke ~10 detik (potong frame berlebih).
  const maxFrames = Math.max(1, Math.floor((maxSec * 1000) / Math.max(avgDelay, 20)));
  const pages = Math.min(meta.pages, maxFrames);
  const frameDelay = delays.length ? delays.slice(0, pages) : 100;

  for (const w of [maxWidth, 320]) {
    const gif = await sharp(buffer, { pages })
      .resize(w)
      .gif({ loop: 0, delay: frameDelay })
      .toBuffer();
    if (!gif.length) throw new Error('File GIF kosong.');
    if (gif.length <= maxBytes) return gif;
  }
  throw new Error('GIF hasil melebihi batas 16 MB.');
}

// Encode ke MP4 gaya GIF WhatsApp: H.264 baseline, yuv420p, tanpa audio,
// moov di depan (faststart). Coba 480px/15fps dulu, fallback 320px/10fps.
async function encodeMp4(inputPath, { maxWidth = 480, fps = 15, maxSec = 10, maxBytes = 16 * 1024 * 1024 } = {}) {
  const outputPath = tmpPath('gif_out', 'mp4');
  const attempts = [
    { w: maxWidth, f: fps },
    { w: 320, f: 10 },
  ];
  try {
    let lastErr = null;
    for (const a of attempts) {
      const vf = `fps=${a.f},scale=${a.w}:-2:flags=lanczos`;
      try {
        await runFfmpeg([
          '-y', '-i', inputPath,
          '-t', String(maxSec),
          '-vf', vf,
          '-c:v', 'libx264',
          '-pix_fmt', 'yuv420p',
          '-profile:v', 'baseline',
          '-level', '3.1',
          '-preset', 'veryfast',
          '-crf', '23',
          '-an',
          '-movflags', '+faststart',
          outputPath,
        ]);
        if (!fs.existsSync(outputPath)) throw new Error('File MP4 tidak berhasil dibuat.');
        const mp4 = fs.readFileSync(outputPath);
        if (!mp4.length) throw new Error('File MP4 kosong.');
        if (mp4.slice(4, 8).toString() !== 'ftyp') throw new Error('Output bukan MP4 valid.');
        if (mp4.length <= maxBytes) return mp4;
        lastErr = new Error(`MP4 hasil ${(mp4.length / 1024 / 1024).toFixed(1)} MB, melebihi batas 16 MB.`);
        try { fs.unlinkSync(outputPath); } catch (e) {}
      } catch (e) {
        lastErr = e;
      }
    }
    throw lastErr || new Error('Gagal membuat MP4.');
  } finally {
    try { if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath); } catch (e) {}
  }
}

// GIF (dari sharp) -> MP4.
async function gifToMp4(gifBuffer, opts = {}) {
  const inputPath = tmpPath('gif_mid', 'gif');
  fs.writeFileSync(inputPath, gifBuffer);
  try {
    return await encodeMp4(inputPath, opts);
  } finally {
    try { if (fs.existsSync(inputPath)) fs.unlinkSync(inputPath); } catch (e) {}
  }
}

// Video -> MP4 langsung via ffmpeg.
async function videoToMp4Ffmpeg(buffer, opts = {}) {
  const inputPath = tmpPath('gif_in', sniffExt(buffer));
  fs.writeFileSync(inputPath, buffer);
  try {
    return await encodeMp4(inputPath, opts);
  } finally {
    try { if (fs.existsSync(inputPath)) fs.unlinkSync(inputPath); } catch (e) {}
  }
}

// buffer: video atau webp animasi. Kembalikan Buffer MP4 (H.264) siap kirim
// sebagai GIF WhatsApp ({ video, gifPlayback: true, mimetype: 'video/mp4' }).
async function videoToMp4(buffer, opts = {}) {
  if (!buffer || !buffer.length) throw new Error('Buffer video kosong.');
  const ext = sniffExt(buffer);
  if (ext === 'webp' || ext === 'gif') {
    const gif = await imageToGif(buffer, opts);
    return gifToMp4(gif, opts);
  }
  return videoToMp4Ffmpeg(buffer, opts);
}

module.exports = { videoToMp4, videoToGif: videoToMp4 };
