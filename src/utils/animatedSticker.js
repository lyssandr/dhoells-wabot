'use strict';
// Video/GIF/stiker animasi -> stiker bergerak WebP 512x512 (<=500 KB, loop).
// Stiker FULL-BLEED: gambar mengisi penuh kanvas 512x512 (scale isi +
// crop tengah, TANPA pad) — tidak ada lagi bar hitam/transparan di sisi
// seperti dulu (dulu: scale muat + pad transparan, di WA tampil hitam).
// Bar hitam yang nempel di dalam video (letterbox/pillarbox) ikut dipotong
// dulu via cropdetect sebelum di-scale.
//
// Kenapa file ini ada, padahal .stiker sudah bisa video?
// videoToSticker di stickerHelper tidak membatasi ukuran hasil — WebP
// animasi 512px/15fps/10 detik gampang tembus 1-3 MB, padahal WhatsApp
// menolak stiker animasi > 500 KB. Util ini mencoba tangga kualitas
// (resolusi/fps/durasi) sampai hasil <= 500 KB, dan memvalidasi outputnya
// benar-benar WebP ANIMASI (bukan satu frame statis).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const sharp = require('sharp');
const { addExif } = require('./stickerHelper');

const MAX_BYTES = 500 * 1024; // batas stiker animasi WhatsApp

function runFfmpeg(args, timeoutMs = 120000) {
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

// ffmpeg yang hasilnya cuma stderr (dipakai cropdetect) — tidak throw.
function runFfmpegStderr(args, timeoutMs = 60000) {
  return new Promise((resolve) => {
    execFile('ffmpeg', args, { timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024 }, (_err, _stdout, stderr) => {
      resolve(String(stderr || ''));
    });
  });
}

// Ukuran frame video (ffprobe), null kalau gagal.
function probeSize(inputPath) {
  return new Promise((resolve) => {
    execFile('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', inputPath], { timeout: 30000 }, (err, stdout) => {
      if (err) return resolve(null);
      const parts = String(stdout || '').trim().split(',');
      const w = parseInt(parts[0], 10);
      const h = parseInt(parts[1], 10);
      resolve(Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0 ? { w, h } : null);
    });
  });
}

// Deteksi bar hitam yang nempel di DALAM video (letterbox/pillarbox):
// cropdetect di 12 frame, ambil crop yang paling sering muncul. Kembali
// null kalau tidak ada bar (crop == ukuran penuh) atau selisihnya < 8px.
// Gagal deteksi apapun = null, jangan pernah gagalkan stiker.
async function detectCrop(inputPath) {
  try {
    const size = await probeSize(inputPath);
    if (!size) return null;
    const stderr = await runFfmpegStderr(['-hide_banner', '-i', inputPath, '-vf', 'cropdetect=limit=24:round=2:reset=0', '-frames:v', '12', '-f', 'null', '-']);
    const counts = new Map();
    for (const m of stderr.matchAll(/crop=(\d+):(\d+):(\d+):(\d+)/g)) {
      const key = m.slice(1, 5).join(':');
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    if (!counts.size) return null;
    let best = null;
    let bestN = 0;
    for (const [key, n] of counts) {
      if (n > bestN) { best = key; bestN = n; }
    }
    const [w, h, x, y] = best.split(':').map(Number);
    if (!w || !h) return null;
    if (size.w - w < 8 && size.h - h < 8) return null;
    return { w, h, x, y };
  } catch (e) {
    return null;
  }
}

function sniffExt(buffer) {
  if (!buffer || buffer.length < 12) return 'bin';
  if (buffer.slice(0, 4).toString() === 'RIFF' && buffer.slice(8, 12).toString() === 'WEBP') return 'webp';
  if (buffer.slice(4, 8).toString() === 'ftyp') return 'mp4';
  if (buffer[0] === 0x1a && buffer[1] === 0x45 && buffer[2] === 0xdf && buffer[3] === 0xa3) return 'webm';
  if (buffer.slice(0, 6).toString() === 'GIF89a' || buffer.slice(0, 6).toString() === 'GIF87a') return 'gif';
  if (buffer.slice(0, 8).toString('hex') === '89504e470d0a1a0a') return 'png';
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpg';
  return 'bin';
}

function tmpPath(prefix, ext) {
  return path.join(os.tmpdir(), `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`);
}

// Cek apakah buffer adalah WebP ANIMASI (chunk VP8X + bit animasi 0x02).
function isAnimatedWebp(buf) {
  if (!buf || buf.length < 30) return false;
  if (buf.slice(0, 4).toString() !== 'RIFF' || buf.slice(8, 12).toString() !== 'WEBP') return false;
  if (buf.slice(12, 16).toString() !== 'VP8X') return false;
  const flags = buf.readUInt8(20);
  return (flags & 0x02) !== 0;
}

// GIF/WebP animasi -> GIF sementara via sharp (decoder webp bawaan ffmpeg
// gagal untuk WebP animasi hasil libwebp). Gambar diam (PNG/JPG/WebP
// 1 frame) ditolak — itu ranahnya .stiker. Video langsung dipakai ffmpeg.
async function prepareInput(buffer, ext) {
  if (ext === 'png' || ext === 'jpg') {
    throw new Error('File itu gambar diam, bukan bergerak. Pakai .stiker untuk gambar statis.');
  }
  if (ext === 'webp' || ext === 'gif') {
    const meta = await sharp(buffer, { pages: -1 }).metadata();
    const pages = meta.pages || 0;
    if (pages < 2) throw new Error('File itu gambar diam, bukan bergerak. Pakai .stiker untuk gambar statis.');
    const gif = await sharp(buffer, { pages }).gif({ loop: 0 }).toBuffer();
    const p = tmpPath('anim_mid', 'gif');
    fs.writeFileSync(p, gif);
    return p;
  }
  const p = tmpPath('anim_in', ext === 'bin' ? 'mp4' : ext);
  fs.writeFileSync(p, buffer);
  return p;
}

// Satu percobaan encode: FULL-BLEED — scale sampai sisi pendek memenuhi
// kanvas lalu crop tengah (force_original_aspect_ratio=increase +
// crop), encoder libwebp_anim, loop selamanya, tanpa audio. Tidak ada
// pad: stiker mengisi penuh 512x512, tanpa bar hitam/transparan di sisi.
async function encodeOnce(inputPath, { w, f, q, t }, crop) {
  const outputPath = tmpPath('anim_out', 'webp');
  const cropF = crop ? `crop=${crop.w}:${crop.h}:${crop.x}:${crop.y},` : '';
  try {
    await runFfmpeg([
      '-y', '-i', inputPath,
      '-t', String(t),
      '-vf', `fps=${f},${cropF}scale=${w}:${w}:force_original_aspect_ratio=increase:flags=lanczos,crop=${w}:${w}`,
      '-c:v', 'libwebp_anim',
      '-loop', '0',
      '-lossless', '0',
      '-q:v', String(q),
      '-preset', 'default',
      '-an',
      outputPath,
    ]);
    if (!fs.existsSync(outputPath)) throw new Error('File WebP tidak berhasil dibuat.');
    const out = fs.readFileSync(outputPath);
    if (!out.length) throw new Error('File WebP kosong.');
    return out;
  } finally {
    try { if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath); } catch (e) {}
  }
}

// buffer: video (mp4/webm/mov) atau GIF/WebP animasi.
// Kembalikan Buffer WebP animasi 512x512 (<=500 KB) + EXIF pack, siap kirim
// sebagai stiker WhatsApp ({ sticker: buffer }).
async function videoToAnimatedSticker(buffer, { packname, author } = {}) {
  if (!buffer || !buffer.length) throw new Error('Buffer video kosong.');
  const ext = sniffExt(buffer);
  const inputPath = await prepareInput(buffer, ext);
  try {
    // Potong dulu bar hitam di dalam video (kalau ada), sekali saja —
    // dipakai ulang di semua anak tangga.
    const crop = await detectCrop(inputPath);
    // Tangga kualitas: turunkan resolusi/fps/durasi sampai <= 500 KB.
    // (Full-bleed = semua piksel berisi konten, jadi butuh anak tangga
    // yang lebih rendah daripada dulu yang masih ada pad transparan.)
    const ladder = [
      { w: 512, f: 15, q: 75, t: 8 },
      { w: 512, f: 12, q: 60, t: 6 },
      { w: 384, f: 12, q: 55, t: 6 },
      { w: 320, f: 10, q: 50, t: 5 },
      { w: 256, f: 10, q: 45, t: 4 },
      { w: 256, f: 8, q: 40, t: 4 },
    ];
    let lastSize = 0;
    let lastErr = null;
    for (const rung of ladder) {
      let out;
      try {
        out = await encodeOnce(inputPath, rung, crop);
      } catch (e) {
        lastErr = e;
        continue;
      }
      lastSize = out.length;
      if (!isAnimatedWebp(out)) {
        lastErr = new Error('Hasil konversi bukan stiker bergerak (hanya 1 frame).');
        continue;
      }
      if (out.length <= MAX_BYTES) return addExif(out, packname, author);
      lastErr = new Error(`Stiker hasil ${(out.length / 1024).toFixed(0)} KB, melebihi batas 500 KB.`);
    }
    throw lastErr || new Error(`Stiker hasil ${(lastSize / 1024).toFixed(0)} KB, melebihi batas 500 KB.`);
  } finally {
    try { if (fs.existsSync(inputPath)) fs.unlinkSync(inputPath); } catch (e) {}
  }
}

module.exports = { videoToAnimatedSticker, isAnimatedWebp, MAX_BYTES };
