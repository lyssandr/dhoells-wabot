'use strict';
// Enhance video di VPS (CPU-only, ffmpeg 6.1.1, 2 CPU — tanpa GPU).
// - jernih: denoise (hqdn3d) + sharpen (cas) + warna (eq) + upscale 720p.
// - smooth: jernih + interpolasi gerak (minterpolate) ke 60fps.
// Ini BUKAN AI upscale (Real-ESRGAN dkk. butuh GPU; di CPU 2-core VPS
// satu klip pendek bisa makan belasan menit) — filter pro-grade ffmpeg
// adalah opsi yang realistis dan cepat di mesin ini.
// Output: MP4 H.264 valid, audio dipertahankan (AAC) kalau ada.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const MAX_BYTES_OUT = 64 * 1024 * 1024;
const LIMITS = {
  jernih: { maxSec: 30, timeoutMs: 300000 },
  smooth: { maxSec: 15, timeoutMs: 480000 },
};

function run(cmd, args, timeoutMs = 60000) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        const tail = String(stderr || err.message || '').slice(-300);
        return reject(new Error(`${cmd} gagal: ${tail}`));
      }
      resolve(stdout);
    });
  });
}

function sniffExt(buffer) {
  if (!buffer || buffer.length < 12) return 'bin';
  if (buffer.slice(0, 4).toString() === 'RIFF' && buffer.slice(8, 12).toString() === 'WEBP') return 'webp';
  if (buffer.slice(4, 8).toString() === 'ftyp') return 'mp4';
  if (buffer[0] === 0x1a && buffer[1] === 0x45 && buffer[2] === 0xdf && buffer[3] === 0xa3) return 'webm';
  if (buffer.slice(0, 6).toString() === 'GIF89a' || buffer.slice(0, 6).toString() === 'GIF87a') return 'gif';
  if (buffer.slice(0, 4).toString() === 'ftyp') return 'mp4';
  // QuickTime/MOV: 'free', 'mdat', 'moov' di offset 4
  const box = buffer.slice(4, 8).toString();
  if (box === 'moov' || box === 'free' || box === 'mdat' || box === 'wide') return 'mov';
  if (buffer.slice(0, 3).toString() === 'FLV') return 'flv';
  return 'bin';
}

function tmpPath(prefix, ext) {
  return path.join(os.tmpdir(), `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`);
}

async function probeVideo(file) {
  const out = await run('ffprobe', ['-v', 'error', '-show_entries',
    'stream=codec_name,codec_type,width,height,r_frame_rate,avg_frame_rate',
    '-show_entries', 'format=duration', '-of', 'json', file], 30000);
  const info = JSON.parse(out);
  const v = (info.streams || []).find((s) => s.codec_type === 'video');
  if (!v) throw new Error('File ini bukan video.');
  const a = (info.streams || []).find((s) => s.codec_type === 'audio');
  const parseRate = (r) => {
    if (!r) return 0;
    const [n, d] = String(r).split('/').map(Number);
    return d ? n / d : n || 0;
  };
  return {
    width: v.width || 0,
    height: v.height || 0,
    fps: parseRate(v.avg_frame_rate) || parseRate(v.r_frame_rate) || 30,
    duration: Number(info.format && info.format.duration) || 0,
    hasAudio: !!a,
  };
}

// buffer: video (mp4/webm/mov). mode: 'jernih' | 'smooth'.
// Kembalikan { buffer, width, height, fps, duration, mode }.
async function enhanceVideo(buffer, { mode = 'jernih' } = {}) {
  if (!buffer || !buffer.length) throw new Error('Buffer video kosong.');
  const lim = LIMITS[mode] || LIMITS.jernih;
  const ext = sniffExt(buffer);
  if (ext === 'webp' || ext === 'gif' || ext === 'bin') {
    throw new Error('File ini bukan video (hanya mp4/webm/mov).');
  }
  const inputPath = tmpPath('enh_in', ext);
  const outputPath = tmpPath('enh_out', 'mp4');
  fs.writeFileSync(inputPath, buffer);
  try {
    const meta = await probeVideo(inputPath);
    if (meta.duration > lim.maxSec) {
      throw new Error(`Video terlalu panjang (${Math.round(meta.duration)} detik, maks ${lim.maxSec} detik untuk mode ${mode === 'smooth' ? 'smooth' : 'jernih'}).`);
    }
    if (meta.duration <= 0) throw new Error('Durasi video tidak terbaca.');

    // Rantai filter: denoise -> (interpolasi kalau smooth) -> sharpen -> warna -> upscale 720p.
    const chain = [`hqdn3d=4:3:6:4.5`];
    if (mode === 'smooth' && meta.fps < 50) {
      chain.push('minterpolate=fps=60:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1');
    }
    chain.push('cas=0.8');
    chain.push('eq=contrast=1.06:saturation=1.12:brightness=0.01');

    const attempts = [
      { w: 1280, crf: 20 },
      { w: 854, crf: 24 },
    ];
    let lastErr = null;
    for (const a of attempts) {
      const vf = `${chain.join(',')},scale=${a.w}:-2:flags=lanczos`;
      const args = [
        '-y', '-i', inputPath,
        '-vf', vf,
        '-c:v', 'libx264',
        '-pix_fmt', 'yuv420p',
        '-preset', 'veryfast',
        '-crf', String(a.crf),
        '-movflags', '+faststart',
      ];
      if (meta.hasAudio) args.push('-map', '0:v:0', '-map', '0:a', '-c:a', 'aac', '-b:a', '128k');
      args.push(outputPath);
      try {
        await run('ffmpeg', args, lim.timeoutMs);
        if (!fs.existsSync(outputPath)) throw new Error('File hasil tidak berhasil dibuat.');
        const out = fs.readFileSync(outputPath);
        if (!out.length) throw new Error('File hasil kosong.');
        if (out.slice(4, 8).toString() !== 'ftyp') throw new Error('Output bukan MP4 valid.');
        if (out.length <= MAX_BYTES_OUT) {
          const outMeta = await probeVideo(outputPath);
          return { buffer: out, width: outMeta.width, height: outMeta.height, fps: Math.round(outMeta.fps), duration: Math.round(outMeta.duration * 10) / 10, mode };
        }
        lastErr = new Error(`Hasil ${(out.length / 1024 / 1024).toFixed(1)} MB, melebihi batas 64 MB.`);
        try { fs.unlinkSync(outputPath); } catch (e) {}
      } catch (e) {
        lastErr = e;
      }
    }
    throw lastErr || new Error('Gagal menjernihkan video.');
  } finally {
    try { if (fs.existsSync(inputPath)) fs.unlinkSync(inputPath); } catch (e) {}
    try { if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath); } catch (e) {}
  }
}

module.exports = { enhanceVideo, LIMITS };
