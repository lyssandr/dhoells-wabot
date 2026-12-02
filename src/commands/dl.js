'use strict';
// Perintah .dl — download video/foto dari link Instagram, TikTok, YouTube.
// Cara pakai: .dl <link>
//
// Backend (dites langsung di VPS 2026-11-17):
//   • Instagram -> yt-dlp (tanpa login, post publik; reel dites OK, 880 KB)
//   • TikTok    -> API tikwm.com (tanpa login, tanpa watermark; video 18 dtk
//                  dites OK, 4,4 MB). Link pendek vm/vt.tiktok.com ikut jalan.
//   • YouTube   -> yt-dlp; TAPI server VPS kena bot-check Google
//                  ("Sign in to confirm you're not a bot") di semua player
//                  client (web/android/ios, dites 2026-11-17). Jadi YT dicoba
//                  dulu, kalau gagal bot kasih pesan jujur + saran (bukan diam).
//                  Jalan kembali kalau IP VPS lepas dari flag, atau kalau
//                  nanti dipasang cookies YouTube (keputusan owner).
//
// Batasan: file maks 45 MB (batas aman kirim WA), maks 2 job bersamaan,
// maks 5 file per link (carousel IG / slideshow TikTok). Hanya post publik;
// akun privat / video dihapus / link profil tidak bisa diunduh.
// Tempelan: tidak ada dependensi npm baru — Node 22 fetch + yt-dlp sistem.
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile } = require('child_process');
const config = require('../../config');

const MAX_BYTES = 45 * 1024 * 1024; // 45 MB
const MAX_FILES = 5;
const MAX_JOBS = 2;
const YTDLP_ABS = '/home/agentuser/.local/bin/yt-dlp';
const TIKWM_API = 'https://www.tikwm.com/api/?url=';

let activeJobs = 0;

function detectPlatform(url) {
  let host = '';
  try { host = new URL(url).hostname.toLowerCase(); } catch { return null; }
  if (host === 'youtu.be' || host.endsWith('.youtu.be')) return 'youtube';
  if (host.endsWith('youtube.com') || host.endsWith('music.youtube.com')) return 'youtube';
  if (host.endsWith('tiktok.com') || host === 'vm.tiktok.com' || host === 'vt.tiktok.com') return 'tiktok';
  if (host.endsWith('instagram.com') || host === 'instagr.am' || host.endsWith('.instagram.com')) return 'instagram';
  return null;
}

function extractUrl(text) {
  const m = String(text || '').match(/https?:\/\/[^\s"'<>]+/i);
  return m ? m[0].replace(/[),.;]+$/, '') : '';
}

function platformLabel(p) {
  return p === 'youtube' ? 'YouTube' : p === 'tiktok' ? 'TikTok' : 'Instagram';
}

function execFileP(file, args, opts) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { timeout: 100000, maxBuffer: 4 * 1024 * 1024, ...opts }, (err, stdout, stderr) => {
      if (err) { err.stdout = stdout; err.stderr = stderr; reject(err); }
      else resolve({ stdout, stderr });
    });
  });
}

async function runYtDlp(args) {
  try {
    return await execFileP(YTDLP_ABS, args);
  } catch (e) {
    if (e && e.code === 'ENOENT') return execFileP('yt-dlp', args);
    throw e;
  }
}

async function downloadToFile(url, dest, timeoutMs) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 10) ClarynBot/1.0' },
    signal: AbortSignal.timeout(timeoutMs || 90000),
    redirect: 'follow',
  });
  if (!res.ok) throw new Error(`Gagal unduh media (HTTP ${res.status}).`);
  const len = Number(res.headers.get('content-length') || 0);
  if (len > MAX_BYTES) throw new Error('File media terlalu besar (maks 45 MB).');
  const ab = await res.arrayBuffer();
  const buf = Buffer.from(ab);
  if (buf.length > MAX_BYTES) throw new Error('File media terlalu besar (maks 45 MB).');
  if (!buf.length) throw new Error('File media kosong.');
  fs.writeFileSync(dest, buf);
  return buf.length;
}

function listMediaFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter((f) => /\.(mp4|mkv|mov|webm|jpg|jpeg|png|webp)$/i.test(f))
    .map((f) => path.join(dir, f))
    .filter((f) => fs.statSync(f).size > 0 && fs.statSync(f).size <= MAX_BYTES)
    .sort();
}

function isVideoFile(f) { return /\.(mp4|mkv|mov|webm)$/i.test(f); }
function shortTitle(s, n) {
  s = String(s || '').replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}

// --- Instagram & YouTube via yt-dlp ---
async function downloadViaYtDlp(url, platform, dir) {
  const outTpl = path.join(dir, '%(title).50s-%(id)s.%(ext)s');
  const base = ['--no-playlist', '--no-warnings', '--max-filesize', '45M',
    '--merge-output-format', 'mp4', '-o', outTpl, url];
  if (platform === 'youtube') {
    base.splice(0, 0, '--js-runtimes', 'node');
    base.splice(base.indexOf('-o'), 0, '-f',
      'bv*[height<=720][ext=mp4]+ba[ext=m4a]/b[height<=720][ext=mp4]/b');
  } else {
    base.splice(base.indexOf('-o'), 0, '-f',
      'bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/b');
  }
  try {
    await runYtDlp(base);
  } catch (e) {
    const tail = String((e.stderr || '') + (e.stdout || '')).slice(-600);
    if (/Sign in to confirm|not a bot|log in/i.test(tail)) {
      const err = new Error('BOTCHECK');
      err.detail = tail; throw err;
    }
    if (/max-filesize|File is larger/i.test(tail)) {
      const err = new Error('TOO_BIG'); err.detail = tail; throw err;
    }
    const err = new Error('YTDLP_FAIL'); err.detail = tail; throw err;
  }
  return listMediaFiles(dir);
}

async function downloadYoutubeAudio(url, dir) {
  const outTpl = path.join(dir, 'audio-%(id)s.%(ext)s');
  await runYtDlp(['--no-playlist', '--no-warnings', '--max-filesize', '45M',
    '--js-runtimes', 'node', '-x', '--audio-format', 'mp3', '-o', outTpl, url]);
  return fs.readdirSync(dir).filter((f) => /\.mp3$/i.test(f)).map((f) => path.join(dir, f));
}

// --- TikTok via tikwm ---
async function downloadViaTikwm(url, dir) {
  // tikwm kadang 502 sesaat (teramati 2026-11-17) — retry 3x.
  let j = null;
  let lastErr = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(TIKWM_API + encodeURIComponent(url), {
        headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 10) ClarynBot/1.0' },
        signal: AbortSignal.timeout(30000),
      });
      if (!res.ok) throw new Error(`TikTok API gagal (HTTP ${res.status}).`);
      j = await res.json();
      break;
    } catch (e) {
      lastErr = e;
      if (attempt < 3) await new Promise((r) => setTimeout(r, 2000 * attempt));
    }
  }
  if (!j) throw lastErr || new Error('TikTok API gagal.');
  if (!j || j.code !== 0 || !j.data) throw new Error('Video TikTok tidak ditemukan / privat / dihapus.');
  const d = j.data;
  const title = shortTitle(d.title || '', 180);
  const author = d.author && d.author.nickname ? ` @${d.author.nickname}` : '';
  const files = [];
  if (Array.isArray(d.images) && d.images.length) {
    for (let i = 0; i < Math.min(d.images.length, MAX_FILES); i++) {
      const dest = path.join(dir, `slide-${i + 1}.jpg`);
      await downloadToFile(d.images[i], dest);
      files.push(dest);
    }
  } else if (d.play) {
    const dest = path.join(dir, 'tiktok.mp4');
    await downloadToFile(d.play, dest);
    files.push(dest);
  } else {
    throw new Error('Video TikTok tidak ditemukan / privat / dihapus.');
  }
  return { files, caption: title ? `🎵 ${title}${author}` : '' };
}

const HELP_TEXT = `
⬇️ *DOWNLOAD VIDEO*

Cara pakai:
*.dl <link video>*

Yang bisa diunduh:
• *Instagram* — reel / post / foto (akun publik)
• *TikTok* — video & slideshow (tanpa watermark)
• *YouTube* — video maks 720p

Contoh:
.dl https://www.tiktok.com/@user/video/123...
.dl https://www.instagram.com/reel/ABC123/
.dl https://youtu.be/xxxxxxxxxxx

• Maks 45 MB per file, maks 5 file per link.
• Akun privat / video dihapus tidak bisa diunduh.
• Hanya untuk konsumsi pribadi — hargai kreatornya ya.
`.trim();

module.exports = {
  name: 'dl',
  aliases: ['download', 'dlvid'],
  description: 'Download video/foto dari link Instagram, TikTok, YouTube',
  execute: async ({ sock, from, m, text }) => {
    const url = extractUrl(text);
    if (!url) {
      await sock.sendMessage(from, { text: HELP_TEXT }, { quoted: m });
      return;
    }
    const platform = detectPlatform(url);
    if (!platform) {
      await sock.sendMessage(from, {
        text: `⚠️ Link itu belum didukung, kak.\n\nYang bisa: *Instagram*, *TikTok*, *YouTube*.\nKirim link video/postingan dari salah satu itu ya.\n\nContoh: *.dl <link>*`,
      }, { quoted: m });
      return;
    }
    if (activeJobs >= MAX_JOBS) {
      await sock.sendMessage(from, {
        text: '⏳ Lagi ada 2 download jalan bareng, kak. Coba lagi sebentar ya.',
      }, { quoted: m });
      return;
    }
    activeJobs++;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botwa-dl-'));
    try {
      try { await sock.sendPresenceUpdate('composing', from); } catch (e) {}
      const label = platformLabel(platform);
      let files = [];
      let caption = '';
      let isAudioFallback = false;

      if (platform === 'tiktok') {
        const r = await downloadViaTikwm(url, dir);
        files = r.files; caption = r.caption;
      } else {
        try {
          files = await downloadViaYtDlp(url, platform, dir);
        } catch (e) {
          if (e.message === 'BOTCHECK') {
            await sock.sendMessage(from, {
              text: `⚠️ *YouTube lagi nolak download dari server bot, kak.*\n\nYouTube minta login ("Sign in to confirm you're not a bot") karena server VPS ke-flag bot. Ini masalah IP server, bukan linknya.\n\nYang masih jalan: *Instagram* dan *TikTok* ✅\n\nKalau Mas mau, nanti aku bisa pasang cookies YouTube dari browser Mas biar YT jalan lagi — tinggal bilang aja.`,
            }, { quoted: m });
            return;
          }
          if (e.message === 'TOO_BIG' && platform === 'youtube') {
            const audio = await downloadYoutubeAudio(url, dir).catch(() => []);
            if (audio.length) { files = audio; isAudioFallback = true; }
            else throw new Error('Video terlalu besar (maks 45 MB) dan audionya juga gagal diunduh.');
          } else if (e.message === 'TOO_BIG') {
            throw new Error('Video terlalu besar (maks 45 MB).');
          } else {
            throw new Error(`Gagal mengunduh ${label} — postingan mungkin privat/dihapus, atau linknya bukan link video/postingan.`);
          }
        }
      }

      if (!files.length) {
        throw new Error(`Tidak ada media yang berhasil diunduh dari link ${label} itu — mungkin privat/dihapus.`);
      }
      files = files.slice(0, MAX_FILES);
      if (!caption && !isAudioFallback) {
        caption = `⬇️ Download dari ${label}`;
      } else if (isAudioFallback) {
        caption = `🎵 Audio YouTube (videonya >45 MB, jadi dikirim audionya)`;
      }

      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        const buf = fs.readFileSync(f);
        const cap = i === 0 ? caption : undefined;
        if (/\.mp3$/i.test(f)) {
          await sock.sendMessage(from, { audio: buf, mimetype: 'audio/mpeg', fileName: path.basename(f), caption: cap }, { quoted: m });
        } else if (isVideoFile(f)) {
          await sock.sendMessage(from, { video: buf, caption: cap, mimetype: 'video/mp4' }, { quoted: m });
        } else {
          await sock.sendMessage(from, { image: buf, caption: cap }, { quoted: m });
        }
      }
    } catch (err) {
      console.error('Error dl command:', err);
      await sock.sendMessage(from, {
        text: `⚠️ *Aduh, maaf kak!*\nGagal download:\n_${err.message || 'Terjadi kesalahan saat mengunduh'}_`,
      }, { quoted: m });
    } finally {
      activeJobs--;
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {}
    }
  },
};

module.exports._detectPlatform = detectPlatform;
module.exports._extractUrl = extractUrl;
module.exports._platformLabel = platformLabel;
