//! Command media: `.sticker`, `.autostiker`, `.togif`, `.gambar`,
//! diporting dari `src/commands/` versi JavaScript beserta utilnya
//! (`stickerHelper.js`, `gifHelper.js`, `autoSticker.js`).
//!
//! Sama seperti commands.rs: teks balasan disamakan kata per kata dan
//! logika keputusan ditulis sebagai fungsi murni supaya bisa dites tanpa
//! koneksi WhatsApp. Konversi media memakai ffmpeg (alat yang sama yang
//! sudah dipakai versi JS untuk stiker video dan GIF); gambar statis di
//! JS memakai sharp, di sini ffmpeg juga supaya tidak perlu crate baru,
//! hasil akhirnya sama: WebP 512x512 padding transparan.
//!
//! Bagian paling bawah berkas ini adalah jalur live whatsapp-rust.
//! Panggilan yang sudah terverifikasi dari dokumentasi resmi
//! (guides/media-handling, api/upload, api/download) ditulis sebagai
//! kode asli; field protobuf yang tidak muncul di halaman itu ditandai
//! BELUM TERVERIFIKASI supaya dicek ke waproto saat integrasi compile.

// Permukaan API diporting mendahului wiring live (tombol, media quote);
// dead_code di modul ini disengaja sampai jalur itu terhubung.
#![allow(dead_code)]
use crate::commands::{FOOTER, PREFIX};
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicU64, Ordering};

// ---------------------------------------------------------------------------
// Konstanta, sama dengan versi JS
// ---------------------------------------------------------------------------

pub const MAX_IMAGE_BYTES: usize = 10 * 1024 * 1024;
pub const MAX_VIDEO_BYTES: usize = 50 * 1024 * 1024;
pub const MAX_TOGIF_BYTES: usize = 50 * 1024 * 1024;
/// Batas stiker statis WhatsApp yang dikejar imageToSticker di JS.
pub const STICKER_STATIC_MAX_BYTES: usize = 100 * 1024;
/// Batas stiker animasi yang dikejar videoToSticker di JS (maks WA 500 KB).
pub const STICKER_ANIMATED_MAX_BYTES: usize = 490 * 1024;
/// Batas MP4 hasil togif di gifHelper.js.
pub const GIF_MP4_MAX_BYTES: usize = 16 * 1024 * 1024;
pub const STICKER_QUALITY_LADDER: [u32; 4] = [80, 60, 40, 25];
pub const STICKER_FPS_LADDER: [u32; 3] = [15, 10, 8];
/// Dari imageQueue.js, dipakai gambar.js.
pub const GAMBAR_MAX_PROMPT: usize = 500;
pub const GAMBAR_MAX_PENDING_PER_CHAT: usize = 3;

const BOT_NAME: &str = "CLARYN";
const OWNER_NAME: &str = "Musa Abdul";
const USER_AGENT: &str = "Mozilla/5.0 (Linux; Android 10) ClarynBot/1.0";

/// Nama command media dari teks pesan, atau None kalau bukan command ini.
/// Prefix dan alias sama dengan versi JS.
pub fn parse_media_command(text: &str) -> Option<&'static str> {
    let body = text.strip_prefix(PREFIX)?.trim_start();
    let name = body.split_whitespace().next()?.to_ascii_lowercase();
    match name.as_str() {
        "sticker" | "s" | "stiker" | "sgif" | "stickergif" => Some("sticker"),
        "autostiker" | "autosticker" => Some("autostiker"),
        "togif" | "gif" | "kegif" | "gifkan" => Some("togif"),
        "gambar" | "image" | "gen" | "buatin" => Some("gambar"),
        _ => None,
    }
}

/// Argumen command: teks sesudah nama command, sudah di-trim.
/// Di JS handler meneruskan `text` sebagai sisa sesudah command.
pub fn command_args(text: &str) -> &str {
    let body = text.strip_prefix(PREFIX).unwrap_or(text).trim_start();
    match body.find(char::is_whitespace) {
        Some(i) => body[i..].trim(),
        None => "",
    }
}

fn first_token(text: &str) -> &str {
    text.split_whitespace().next().unwrap_or("")
}

fn is_url(token: &str) -> bool {
    let lower = token.to_ascii_lowercase();
    lower.starts_with("http://") || lower.starts_with("https://")
}

// ---------------------------------------------------------------------------
// .sticker — metadata pack, validasi, teks
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StickerPack {
    pub packname: String,
    pub author: String,
}

/// Parse nama pack dan author dari argumen `.sticker`, porting sticker.js:
/// token URL dibuang dulu, `NamaPack | NamaAuthor` dipecah di `|` pertama
/// (sisa sesudah `|` kedua dibuang, sama seperti parts[1] di JS), teks
/// tanpa `|` jadi nama pack. Default pack `CLARYN BOT ✨`, author nama
/// pengirim atau owner.
pub fn parse_sticker_pack(args: &str, sender_name: Option<&str>) -> StickerPack {
    let mut pack = StickerPack {
        packname: format!("{BOT_NAME} BOT ✨"),
        author: sender_name
            .filter(|s| !s.is_empty())
            .unwrap_or(OWNER_NAME)
            .to_string(),
    };
    let pack_text = args
        .split_whitespace()
        .filter(|t| !is_url(t))
        .collect::<Vec<_>>()
        .join(" ");
    if let Some((name, rest)) = pack_text.split_once('|') {
        let name = name.trim();
        if !name.is_empty() {
            pack.packname = name.to_string();
        }
        let author = rest.split('|').next().unwrap_or("").trim();
        if !author.is_empty() {
            pack.author = author.to_string();
        }
    } else if !pack_text.is_empty() {
        pack.packname = pack_text;
    }
    pack
}

/// JSON metadata EXIF stiker, sama persis dengan addExif di stickerHelper.js.
pub fn sticker_exif_json(pack: &StickerPack) -> String {
    format!(
        "{{\"sticker-pack-id\":\"com.claryn.sticker\",\"sticker-pack-name\":\"{}\",\"sticker-pack-publisher\":\"{}\",\"emojis\":[\"✨\",\"🌸\"]}}",
        json_escape(&pack.packname),
        json_escape(&pack.author),
    )
}

fn json_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out
}

/// Sisipkan metadata EXIF WhatsApp ke buffer WebP, porting addExif di
/// stickerHelper.js byte per byte. WebP sederhana (VP8 /VP8L) dibungkus
/// header VP8X baru; WebP animasi (VP8X) disisipi chunk EXIF sesudah
/// headernya. Buffer yang tidak dikenal atau terlalu pendek dikembalikan
/// apa adanya, sama seperti jalur catch di JS.
pub fn add_sticker_exif(webp: &[u8], pack: &StickerPack) -> Vec<u8> {
    let json = sticker_exif_json(pack).into_bytes();
    let mut exif_payload = Vec::with_capacity(22 + json.len());
    exif_payload.extend_from_slice(&[
        0x49, 0x49, 0x2A, 0x00, 0x08, 0x00, 0x00, 0x00, 0x01, 0x00, 0x41, 0x57, 0x07, 0x00, 0x00,
        0x00, 0x00, 0x00, 0x16, 0x00, 0x00, 0x00,
    ]);
    exif_payload[14..18].copy_from_slice(&(json.len() as u32).to_le_bytes());
    exif_payload.extend_from_slice(&json);

    let mut exif_chunk = Vec::with_capacity(8 + exif_payload.len() + 1);
    exif_chunk.extend_from_slice(b"EXIF");
    exif_chunk.extend_from_slice(&(exif_payload.len() as u32).to_le_bytes());
    exif_chunk.extend_from_slice(&exif_payload);
    if exif_payload.len() % 2 == 1 {
        exif_chunk.push(0);
    }

    if webp.len() < 16 {
        return webp.to_vec();
    }
    let chunk_type = &webp[12..16];
    let body: Vec<u8> = if chunk_type == b"VP8 " || chunk_type == b"VP8L" {
        let vp8x_header: [u8; 18] = [
            0x56, 0x50, 0x38, 0x58, // 'VP8X'
            0x0A, 0x00, 0x00, 0x00, // panjang 10
            0x08, 0x00, 0x00, 0x00, // flags: bit 3 = EXIF
            0xFF, 0x01, 0x00, // lebar 512 (disimpan w-1)
            0xFF, 0x01, 0x00, // tinggi 512
        ];
        let mut body = Vec::with_capacity(18 + exif_chunk.len() + webp.len() - 12);
        body.extend_from_slice(&vp8x_header);
        body.extend_from_slice(&exif_chunk);
        body.extend_from_slice(&webp[12..]);
        body
    } else if chunk_type == b"VP8X" {
        if webp.len() < 30 {
            return webp.to_vec();
        }
        let mut vp8x_chunk = webp[12..30].to_vec();
        vp8x_chunk[8] |= 0x08; // offset 20 di file = offset 8 di chunk
        let mut body = Vec::with_capacity(18 + exif_chunk.len() + webp.len() - 30);
        body.extend_from_slice(&vp8x_chunk);
        body.extend_from_slice(&exif_chunk);
        body.extend_from_slice(&webp[30..]);
        body
    } else {
        return webp.to_vec();
    };

    let mut out = Vec::with_capacity(12 + body.len());
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&((body.len() + 4) as u32).to_le_bytes());
    out.extend_from_slice(b"WEBP");
    out.extend_from_slice(&body);
    out
}

/// Keputusan validasi unduhan URL `.sticker`, porting downloadUrl di
/// sticker.js. Urutan cek dan teks error sama persis. `Ok(is_video)`
/// kalau lolos; unduhan HTTP-nya sendiri butuh crate HTTP (lihat laporan
/// integrasi), fungsi ini murni supaya keputusannya bisa dites.
pub fn validate_sticker_url_download(
    http_status: u16,
    content_type: &str,
    content_length: usize,
    body_len: usize,
) -> std::result::Result<bool, String> {
    if !(200..300).contains(&http_status) {
        return Err(format!("Gagal unduh link (HTTP {http_status})."));
    }
    let ty = content_type.to_ascii_lowercase();
    let is_video = ty.starts_with("video/");
    let limit = if is_video {
        MAX_VIDEO_BYTES
    } else {
        MAX_IMAGE_BYTES
    };
    if content_length > limit {
        return Err(format!(
            "File di link terlalu besar (maks {}).",
            if is_video {
                "50 MB video"
            } else {
                "10 MB gambar"
            }
        ));
    }
    if !ty.is_empty() && !ty.starts_with("image/") && !ty.starts_with("video/") {
        return Err(format!("Link itu bukan gambar/video (tipe: {ty})."));
    }
    if body_len == 0 {
        return Err("File di link kosong.".to_string());
    }
    if is_video && body_len > MAX_VIDEO_BYTES {
        return Err("Video di link terlalu besar (maks 50 MB).".to_string());
    }
    if !is_video && body_len > MAX_IMAGE_BYTES {
        return Err("Gambar di link terlalu besar (maks 10 MB).".to_string());
    }
    Ok(is_video)
}

/// Cek ukuran buffer media hasil unduh `.sticker`, teks error sama dengan JS.
pub fn check_sticker_media_size(is_video: bool, len: usize) -> std::result::Result<(), String> {
    if len == 0 {
        return Err("Gagal mengunduh file media.".to_string());
    }
    if !is_video && len > MAX_IMAGE_BYTES {
        return Err("Gambar terlalu besar (maks 10 MB).".to_string());
    }
    if is_video && len > MAX_VIDEO_BYTES {
        return Err("Video terlalu besar (maks 50 MB).".to_string());
    }
    Ok(())
}

/// Teks bantuan `.sticker` saat tidak ada media maupun link, kata per kata
/// dari sticker.js. Tombol interaktif di JS belum dipakai (sama seperti
/// .ping), yang dikirim jalur teks fallback-nya.
pub fn sticker_help(sender_name: Option<&str>) -> String {
    let example_author = sender_name.filter(|s| !s.is_empty()).unwrap_or("Musa");
    format!(
        "╔════════════════════════════════════╗\n   ✧ ✦  Ｓ Ｔ Ｉ Ｃ Ｋ Ｅ Ｒ  Ｍ Ａ Ｋ Ｅ Ｒ  ✦ ✧\n╚════════════════════════════════════╝\n\n⚠️ *Format belum sesuai, kak!*\n\n╭─「 💡 ＣＡＲＡ  ＰＡＫＡＩ 」\n│ ⭔ *Kirim Foto Langsung:*\n│   Kirim foto dengan caption *{PREFIX}sticker* atau *{PREFIX}s*\n│\n│ ⭔ *Balas/Quote Foto:*\n│   Balas foto/video yang ada dengan teks *{PREFIX}sticker* atau *{PREFIX}s*\n│\n│ ⭔ *Dari Link:*\n│   *{PREFIX}sticker <link gambar/video>*\n│\n│ ⭔ *Kustom Nama Stiker:*\n│   *{PREFIX}sticker NamaPack | NamaAuthor*\n│   _(Contoh: {PREFIX}s Claryn Pack | {example_author})_\n╰───────────────────────────\n\n{FOOTER}"
    )
}

pub fn sticker_error_reply(message: &str) -> String {
    let msg = if message.is_empty() {
        "Terjadi kesalahan saat memproses stiker"
    } else {
        message
    };
    format!("⚠️ *Aduh, maaf kak!*\nGagal membuat stiker:\n_{msg}_")
}

// ---------------------------------------------------------------------------
// Konversi media via ffmpeg (stickerHelper.js + gifHelper.js)
// ---------------------------------------------------------------------------

static TMP_COUNTER: AtomicU64 = AtomicU64::new(0);

fn tmp_path(prefix: &str, ext: &str) -> PathBuf {
    let n = TMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    std::env::temp_dir().join(format!("{prefix}_{}_{n}.{ext}", std::process::id()))
}

fn run_ffmpeg(args: &[String]) -> std::result::Result<(), String> {
    let output = Command::new("ffmpeg")
        .args(args)
        .output()
        .map_err(|e| format!("ffmpeg gagal: {e}"))?;
    if output.status.success() {
        Ok(())
    } else {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let tail: String = stderr
            .chars()
            .rev()
            .take(300)
            .collect::<String>()
            .chars()
            .rev()
            .collect();
        Err(format!("ffmpeg gagal: {tail}"))
    }
}

/// Filter video stiker animasi, sama dengan vf di videoToSticker.
pub fn sticker_video_filter(fill: bool, fps: u32) -> String {
    if fill {
        format!("scale=512:512:force_original_aspect_ratio=increase,crop=512:512,fps={fps}")
    } else {
        format!(
            "scale=512:512:force_original_aspect_ratio=decrease,fps={fps},pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000"
        )
    }
}

/// Gambar statis jadi stiker WebP 512x512, padanan imageToSticker.
/// JS memakai sharp; di sini ffmpeg dengan tangga kualitas yang sama
/// (80, 60, 40, 25) sampai hasil <= 100 KB.
pub fn image_to_sticker(buffer: &[u8], pack: &StickerPack) -> std::result::Result<Vec<u8>, String> {
    let input = tmp_path("stk_img_in", "bin");
    let output = tmp_path("stk_img_out", "webp");
    let result = (|| {
        std::fs::write(&input, buffer).map_err(|e| e.to_string())?;
        let mut webp = Vec::new();
        for quality in STICKER_QUALITY_LADDER {
            run_ffmpeg(&[
                "-y".into(),
                "-i".into(),
                input.to_string_lossy().into_owned(),
                "-vf".into(),
                "scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000".into(),
                "-c:v".into(),
                "libwebp".into(),
                "-quality".into(),
                quality.to_string(),
                "-frames:v".into(),
                "1".into(),
                output.to_string_lossy().into_owned(),
            ])?;
            webp = std::fs::read(&output).map_err(|e| e.to_string())?;
            if webp.len() <= STICKER_STATIC_MAX_BYTES {
                break;
            }
        }
        Ok(add_sticker_exif(&webp, pack))
    })();
    let _ = std::fs::remove_file(&input);
    let _ = std::fs::remove_file(&output);
    result
}

/// Video pendek jadi stiker animasi, porting videoToSticker: lewati 0,3
/// detik pertama (frame hitam), maks 10 detik, tangga fps 15/10/8 dan
/// kualitas 80/60/40/25 sampai hasil <= 490 KB.
pub fn video_to_sticker(
    buffer: &[u8],
    pack: &StickerPack,
    fill: bool,
) -> std::result::Result<Vec<u8>, String> {
    let input = tmp_path("stk_in", "mp4");
    let output = tmp_path("stk_out", "webp");
    let result = (|| {
        std::fs::write(&input, buffer).map_err(|e| e.to_string())?;
        let mut webp: Option<Vec<u8>> = None;
        let mut last_err: Option<String> = None;
        'outer: for fps in STICKER_FPS_LADDER {
            let vf = sticker_video_filter(fill, fps);
            for quality in STICKER_QUALITY_LADDER {
                let args: Vec<String> = vec![
                    "-y".into(),
                    "-ss".into(),
                    "0.3".into(),
                    "-i".into(),
                    input.to_string_lossy().into_owned(),
                    "-t".into(),
                    "10".into(),
                    "-vf".into(),
                    vf.clone(),
                    "-c:v".into(),
                    "libwebp".into(),
                    "-loop".into(),
                    "0".into(),
                    "-preset".into(),
                    "default".into(),
                    "-quality".into(),
                    quality.to_string(),
                    "-an".into(),
                    output.to_string_lossy().into_owned(),
                ];
                match run_ffmpeg(&args) {
                    Ok(()) => {
                        if let Ok(bytes) = std::fs::read(&output) {
                            let done = bytes.len() <= STICKER_ANIMATED_MAX_BYTES;
                            webp = Some(bytes);
                            if done {
                                break 'outer;
                            }
                        }
                    }
                    Err(e) => last_err = Some(e),
                }
            }
        }
        match webp {
            Some(bytes) => Ok(add_sticker_exif(&bytes, pack)),
            None => Err(last_err
                .unwrap_or_else(|| "File stiker animasi tidak berhasil dibuat.".to_string())),
        }
    })();
    let _ = std::fs::remove_file(&input);
    let _ = std::fs::remove_file(&output);
    result
}

/// Deteksi format dari magic bytes, porting sniffExt di gifHelper.js.
pub fn sniff_ext(buffer: &[u8]) -> &'static str {
    if buffer.len() < 12 {
        return "bin";
    }
    if &buffer[0..4] == b"RIFF" && &buffer[8..12] == b"WEBP" {
        return "webp";
    }
    if &buffer[4..8] == b"ftyp" {
        return "mp4";
    }
    if buffer[0..4] == [0x1a, 0x45, 0xdf, 0xa3] {
        return "webm";
    }
    if &buffer[0..6] == b"GIF89a" || &buffer[0..6] == b"GIF87a" {
        return "gif";
    }
    "bin"
}

/// Argumen ffmpeg encode MP4 gaya GIF, sama dengan encodeMp4 di gifHelper.js.
pub fn gif_mp4_ffmpeg_args(input: &Path, output: &Path, width: u32, fps: u32) -> Vec<String> {
    vec![
        "-y".into(),
        "-i".into(),
        input.to_string_lossy().into_owned(),
        "-t".into(),
        "10".into(),
        "-vf".into(),
        format!("fps={fps},scale={width}:-2:flags=lanczos"),
        "-c:v".into(),
        "libx264".into(),
        "-pix_fmt".into(),
        "yuv420p".into(),
        "-profile:v".into(),
        "baseline".into(),
        "-level".into(),
        "3.1".into(),
        "-preset".into(),
        "veryfast".into(),
        "-crf".into(),
        "23".into(),
        "-an".into(),
        "-movflags".into(),
        "+faststart".into(),
        output.to_string_lossy().into_owned(),
    ]
}

fn encode_gif_mp4(input: &Path) -> std::result::Result<Vec<u8>, String> {
    let output = tmp_path("gif_out", "mp4");
    let result = (|| {
        let mut last_err: Option<String> = None;
        for (width, fps) in [(480, 15), (320, 10)] {
            match run_ffmpeg(&gif_mp4_ffmpeg_args(input, &output, width, fps)) {
                Ok(()) => {
                    let mp4 = std::fs::read(&output)
                        .map_err(|_| "File MP4 tidak berhasil dibuat.".to_string())?;
                    if mp4.is_empty() {
                        last_err = Some("File MP4 kosong.".to_string());
                        continue;
                    }
                    if mp4.len() < 8 || &mp4[4..8] != b"ftyp" {
                        last_err = Some("Output bukan MP4 valid.".to_string());
                        continue;
                    }
                    if mp4.len() <= GIF_MP4_MAX_BYTES {
                        return Ok(mp4);
                    }
                    last_err = Some(format!(
                        "MP4 hasil {:.1} MB, melebihi batas 16 MB.",
                        mp4.len() as f64 / 1024.0 / 1024.0
                    ));
                    let _ = std::fs::remove_file(&output);
                }
                Err(e) => last_err = Some(e),
            }
        }
        Err(last_err.unwrap_or_else(|| "Gagal membuat MP4.".to_string()))
    })();
    let _ = std::fs::remove_file(&output);
    result
}

/// Video jadi MP4 gaya GIF WhatsApp, porting videoToMp4 untuk masukan
/// video. Masukan WebP animasi/GIF di JS lewat sharp dulu karena decoder
/// WebP ffmpeg gagal untuk hasil libwebp; padanan Rust-nya butuh crate
/// image/webp, jadi cabang itu ditandai jelas, bukan ditebak.
pub fn video_to_gif_mp4(buffer: &[u8]) -> std::result::Result<Vec<u8>, String> {
    if buffer.is_empty() {
        return Err("Buffer video kosong.".to_string());
    }
    let ext = sniff_ext(buffer);
    if ext == "webp" || ext == "gif" {
        return Err(
            "Stiker animasi belum bisa diubah di versi Rust (butuh decoder WebP animasi)."
                .to_string(),
        );
    }
    let input = tmp_path("gif_in", ext);
    let result = (|| {
        std::fs::write(&input, buffer).map_err(|e| e.to_string())?;
        encode_gif_mp4(&input)
    })();
    let _ = std::fs::remove_file(&input);
    result
}

// ---------------------------------------------------------------------------
// .togif — validasi dan teks
// ---------------------------------------------------------------------------

/// Keputusan validasi unduhan URL `.togif`, porting downloadUrl di togif.js.
pub fn validate_togif_url_download(
    http_status: u16,
    content_type: &str,
    content_length: usize,
    body_len: usize,
) -> std::result::Result<(), String> {
    if !(200..300).contains(&http_status) {
        return Err(format!("Gagal unduh link (HTTP {http_status})."));
    }
    let ty = content_type.to_ascii_lowercase();
    if content_length > MAX_TOGIF_BYTES {
        return Err("File di link terlalu besar (maks 50 MB).".to_string());
    }
    if !ty.is_empty() && !ty.starts_with("video/") && !ty.contains("webp") && !ty.contains("gif") {
        return Err(format!("Link itu bukan video/GIF (tipe: {ty})."));
    }
    if body_len > MAX_TOGIF_BYTES {
        return Err("File di link terlalu besar (maks 50 MB).".to_string());
    }
    if body_len == 0 {
        return Err("File di link kosong.".to_string());
    }
    Ok(())
}

pub fn togif_help() -> String {
    format!(
        "╔════════════════════════════════════╗\n   ✧ ✦  Ｖ Ｉ Ｄ Ｅ Ｏ  ➜  Ｇ Ｉ Ｆ  ✦ ✧\n╚════════════════════════════════════╝\n\n⚠️ *Format belum sesuai, kak!*\n\n╭─「 💡 ＣＡＲＡ  ＰＡＫＡＩ 」\n│ ⭔ *Balas Video:*\n│   Balas video dengan teks *{PREFIX}togif*\n│\n│ ⭔ *Kirim Video Langsung:*\n│   Kirim video dengan caption *{PREFIX}togif*\n│\n│ ⭔ *Dari Stiker Animasi:*\n│   Balas stiker bergerak dengan *{PREFIX}togif*\n│\n│ ⭔ *Dari Link:*\n│   *{PREFIX}togif <link video>*\n╰───────────────────────────\n• GIF diambil dari 10 detik pertama, maks 480px.\n• Video sumber maks 50 MB.\n\n{FOOTER}"
    )
}

pub fn togif_error_reply(message: &str) -> String {
    let msg = if message.is_empty() {
        "Terjadi kesalahan saat memproses video"
    } else {
        message
    };
    format!("⚠️ *Aduh, maaf kak!*\nGagal membuat GIF:\n_{msg}_")
}

// ---------------------------------------------------------------------------
// .autostiker — argumen, teks, state per chat, keputusan hook
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AutoStikerArg {
    On,
    Off,
    Status,
}

pub fn parse_autostiker_arg(args: &str) -> AutoStikerArg {
    match args.trim().to_ascii_lowercase().as_str() {
        "on" | "aktif" | "1" | "enable" => AutoStikerArg::On,
        "off" | "mati" | "0" | "disable" => AutoStikerArg::Off,
        _ => AutoStikerArg::Status,
    }
}

pub fn autostiker_where(is_group: bool, group_name: Option<&str>) -> String {
    if is_group {
        format!(
            "grup *{}*",
            group_name.filter(|s| !s.is_empty()).unwrap_or("ini")
        )
    } else {
        "chat pribadi ini".to_string()
    }
}

pub fn autostiker_denied_reply() -> &'static str {
    "⚠️ *Auto-Stiker khusus owner ya, kak.*"
}

pub fn autostiker_on_reply(where_text: &str, is_group: bool) -> String {
    let mut text = format!(
        "✅ *AUTO-STIKER AKTIF* di {where_text}.\n\nMulai sekarang, tiap foto/video yang masuk langsung aku ubah jadi stiker otomatis — nggak perlu ketik perintah lagi.\n\nMatikan dengan *{PREFIX}autostiker off*."
    );
    if is_group {
        text.push_str("\n\n⚠️ Di grup, foto/video dari *semua member* akan diubah jadi stiker.");
    }
    text
}

pub fn autostiker_off_reply(where_text: &str) -> String {
    format!("✅ *AUTO-STIKER MATI* di {where_text}.")
}

pub fn autostiker_status_reply(where_text: &str, on: bool) -> String {
    format!(
        "🎨 *AUTO-STIKER*\n\nStatus di {where_text}: *{}*\n\n• *{PREFIX}autostiker on* — aktifkan\n• *{PREFIX}autostiker off* — matikan\n\nKalau aktif, tiap foto/video yang masuk langsung jadi stiker. Video maks 30 detik, foto maks 10 MB.",
        if on { "AKTIF ✅" } else { "MATI ❌" }
    )
}

/// State auto-stiker per chat, porting loadState/saveState di
/// autoSticker.js. Format file sama: objek JSON `{ "jid": true }`.
/// Parser-nya sengaja kecil karena bentuknya tetap; JID tidak mengandung
/// karakter yang perlu escape rumit.
pub struct AutoStickerState {
    path: PathBuf,
}

impl AutoStickerState {
    pub fn new(path: PathBuf) -> Self {
        Self { path }
    }

    fn load(&self) -> BTreeSet<String> {
        let Ok(content) = std::fs::read_to_string(&self.path) else {
            return BTreeSet::new();
        };
        parse_autostiker_json(&content)
    }

    fn save(&self, state: &BTreeSet<String>) {
        if let Some(parent) = self.path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let entries: Vec<String> = state
            .iter()
            .map(|jid| format!("  \"{}\": true", json_escape(jid)))
            .collect();
        let body = if entries.is_empty() {
            "{}".to_string()
        } else {
            format!("{{\n{}\n}}", entries.join(",\n"))
        };
        let _ = std::fs::write(&self.path, body);
    }

    pub fn is_on(&self, chat_jid: &str) -> bool {
        !chat_jid.is_empty() && self.load().contains(chat_jid)
    }

    pub fn set(&self, chat_jid: &str, on: bool) {
        if chat_jid.is_empty() {
            return;
        }
        let mut state = self.load();
        if on {
            state.insert(chat_jid.to_string());
        } else {
            state.remove(chat_jid);
        }
        self.save(&state);
    }
}

fn parse_autostiker_json(content: &str) -> BTreeSet<String> {
    let mut out = BTreeSet::new();
    let bytes = content.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'"' {
            let mut j = i + 1;
            let mut key = String::new();
            while j < bytes.len() && bytes[j] != b'"' {
                if bytes[j] == b'\\' && j + 1 < bytes.len() {
                    j += 1;
                }
                key.push(bytes[j] as char);
                j += 1;
            }
            // Kunci dihitung aktif hanya kalau nilainya true.
            let rest = content[j..].trim_start_matches(['"', ' ', '\t', '\n', '\r', ':']);
            if rest.starts_with("true") {
                out.insert(key);
            }
            i = j + 1;
        } else {
            i += 1;
        }
    }
    out
}

/// Jenis media yang dikenali hook auto-stiker dan command sticker.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MediaKind {
    Image,
    Video,
    DocumentImage,
    AnimatedSticker,
    Other,
}

/// Keputusan hook pasif auto-stiker, porting aturan skip di
/// autoSticker.js. `message_type` adalah kunci pertama pesan Baileys
/// (mis. "imageMessage"); di whatsapp-rust padanannya ditentukan saat
/// integrasi dari field pesan yang terisi.
#[allow(clippy::too_many_arguments)]
pub fn auto_sticker_should_convert(
    enabled: bool,
    from_me: bool,
    chat_jid: &str,
    message_type: &str,
    body: &str,
    kind: MediaKind,
    video_seconds: Option<u64>,
) -> bool {
    const SKIP_TYPES: [&str; 5] = [
        "reactionMessage",
        "protocolMessage",
        "pollUpdateMessage",
        "senderKeyDistributionMessage",
        "stickerMessage",
    ];
    if !enabled || from_me {
        return false;
    }
    if chat_jid.is_empty() || chat_jid == "status@broadcast" || chat_jid.ends_with("@broadcast") {
        return false;
    }
    if SKIP_TYPES.contains(&message_type) {
        return false;
    }
    if body.starts_with(PREFIX) {
        return false;
    }
    match kind {
        MediaKind::Image | MediaKind::DocumentImage => true,
        MediaKind::Video => video_seconds.map(|s| s <= 30).unwrap_or(true),
        MediaKind::AnimatedSticker | MediaKind::Other => false,
    }
}

// ---------------------------------------------------------------------------
// .gambar — keputusan dan teks (layanan generate/edit menyusul di integrasi)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GambarAction {
    Help,
    AskEditInstruction,
    PromptTooLong,
    Edit,
    Generate,
}

/// Urutan keputusan gambar.js: tanpa prompt dan tanpa foto tampilkan
/// bantuan; ada foto tanpa instruksi minta instruksi; prompt di atas
/// 500 karakter ditolak; ada foto berarti edit; selain itu generate.
pub fn gambar_action(prompt: &str, has_media: bool) -> GambarAction {
    let prompt = prompt.trim();
    if prompt.is_empty() && !has_media {
        GambarAction::Help
    } else if prompt.is_empty() && has_media {
        GambarAction::AskEditInstruction
    } else if prompt.chars().count() > GAMBAR_MAX_PROMPT {
        GambarAction::PromptTooLong
    } else if has_media {
        GambarAction::Edit
    } else {
        GambarAction::Generate
    }
}

/// Potong prompt untuk ditampilkan, porting shortPrompt di gambar.js.
/// JS menghitung satuan UTF-16; di sini karakter Unicode, beda hanya
/// untuk emoji astral di prompt yang sangat panjang.
pub fn short_prompt(prompt: &str) -> String {
    if prompt.chars().count() > 120 {
        let head: String = prompt.chars().take(120).collect();
        format!("{head}…")
    } else {
        prompt.to_string()
    }
}

pub fn gambar_help() -> String {
    format!(
        "╔════════════════════════════════════╗\n   ✧ ✦  Ｇ Ｅ Ｎ Ｅ Ｒ Ａ Ｔ Ｅ  Ｆ Ｏ Ｔ Ｏ  ✦ ✧\n╚════════════════════════════════════╝\n\n🎨 *Minta aku buatkan foto, Sayang~*\n\n╭─「 💡 ＣＡＲＡ  ＰＡＫＡＩ 」\n│ ⭔ Buat foto baru (Gemini, cepat ~30 detik):\n│   *{PREFIX}gambar <deskripsi fotonya>*\n│   Contoh:\n│   *{PREFIX}gambar kucing oren pakai syal merah*\n│   *{PREFIX}gambar mobil Supra mk4 di jalan Tokyo hujan*\n│\n│ ⭔ Edit foto (balas foto / kirim foto + caption):\n│   *{PREFIX}gambar <instruksi editnya>*\n│   Contoh:\n│   *{PREFIX}gambar ubah jadi gaya anime*\n│   *{PREFIX}gambar ganti background jadi pantai*\n╰───────────────────────────\n• Buat foto baru langsung via Gemini ⚡ (~30 detik).\n• Edit foto lewat Muse, tunggu sekitar 1-2 menit ya.\n• Deskripsimu aku olah dulu jadi prompt profesional, supaya hasilnya\n  bagus dan sesuai yang kamu mau.\n• Maks {GAMBAR_MAX_PENDING_PER_CHAT} foto antre per chat (untuk edit / fallback)."
    )
}

pub fn gambar_ask_edit_reply() -> &'static str {
    "🎨 *Mau diedit jadi apa, Sayang?*\n\nBalas foto ini lagi dengan:\n*.gambar <instruksi editnya>*\n\nContoh: *.gambar ubah jadi gaya anime*"
}

pub fn gambar_prompt_too_long_reply() -> String {
    format!("⚠️ Deskripsinya kepanjangan, Sayang — maks {GAMBAR_MAX_PROMPT} karakter ya.")
}

pub fn gambar_edit_download_failed_reply(reason: &str) -> String {
    let reason = if reason.is_empty() {
        "error tidak diketahui"
    } else {
        reason
    };
    format!(
        "⚠️ *Aduh, maaf kak!*\nGagal mengunduh fotonya ({reason}). Coba kirim ulang fotonya ya."
    )
}

pub fn gambar_queue_full_reply() -> String {
    format!(
        "⏳ Antrean edit di chat ini lagi penuh ({GAMBAR_MAX_PENDING_PER_CHAT} foto). Tunggu yang sekarang selesai dulu ya, Sayang."
    )
}

pub fn gambar_edit_queued_reply(prompt: &str) -> String {
    format!(
        "✏️ *Siap, Sayang~*\n\nAku lagi edit fotonya:\n_\"{}\"_\n\nEditnya lewat Muse ya (Gemini belum bisa edit foto), tunggu sekitar 1-2 menit, nanti hasil editnya aku kirim di sini. ✨",
        short_prompt(prompt)
    )
}

pub fn gambar_generate_start_reply(prompt: &str) -> String {
    format!(
        "🎨 *Siap, Sayang~*\n\nAku lagi buatin fotonya (Gemini, cepat):\n_\"{}\"_\n\nTunggu sekitar 30 detik ya. ✨",
        short_prompt(prompt)
    )
}

pub fn gambar_generate_caption(prompt: &str) -> String {
    format!(
        "🎨 *Ini fotonya, Sayang~*\n\n_\"{}\"_\n\nDibuat via Gemini ⚡",
        short_prompt(prompt)
    )
}

pub fn gambar_generate_fallback_reply() -> &'static str {
    "⚠️ Gemini lagi bermasalah, Sayang — aku proses lewat Muse, tunggu sekitar 1-2 menit ya. ✨"
}

pub fn gambar_generate_failed_reply() -> &'static str {
    "⚠️ *Aduh, maaf kak!*\nGemini lagi error dan antreannya penuh, coba lagi sebentar ya."
}

pub fn gambar_edit_enqueue_failed_reply() -> &'static str {
    "⚠️ *Aduh, maaf kak!*\nGagal mengajukan edit foto, coba lagi ya."
}

pub fn gambar_error_reply() -> &'static str {
    "⚠️ *Aduh, maaf kak!*\nGagal membuat foto, coba lagi ya."
}

// ---------------------------------------------------------------------------
// Jalur live whatsapp-rust 0.8
//
// Terverifikasi dari dokumentasi resmi:
// - Unduh: client.download(&media, DownloadLimits::default()).await
//   untuk image/video/document/sticker message (guides/media-handling,
//   api/download). Trait Downloadable di whatsapp_rust::wacore::download.
// - Upload: client.upload(bytes, MediaType::Sticker, Default::default())
//   .await -> UploadResponse { url, direct_path, media_key,
//   file_enc_sha256, file_sha256, file_length, media_key_timestamp, .. }
//   dengan helper *_vec() (api/upload). MediaType di
//   whatsapp_rust::wacore::download::MediaType, varian Sticker ada.
// - Kirim: bangun wa::Message lalu client.send_message(chat_jid, message)
//   (contoh api/upload). ImageMessage terverifikasi field per field.
//
// BELUM TERVERIFIKASI di halaman yang dibaca, cek ke waproto saat compile:
// - Field StickerMessage selain png_thumbnail (url, direct_path,
//   media_key, file_sha256, file_enc_sha256, file_length,
//   media_key_timestamp, mimetype, is_animated diasumsikan sejajar
//   ImageMessage).
// - Field gif_playback di VideoMessage.
// - Path tipe UploadResponse (diasumsikan whatsapp_rust::upload::
//   UploadResponse) dan tipe JID untuk send_message.
// - Akses pesan yang di-quote dari MessageContext untuk unduh media
//   balasan; unduh dari objek pesannya sendiri sudah terverifikasi.
// - Tombol interaktif dan presence "composing": tidak ada di api/send,
//   jalur teks fallback yang dipakai, sama seperti .ping.
// ---------------------------------------------------------------------------

use whatsapp_rust::client::Client;
use whatsapp_rust::download::DownloadLimits;
use whatsapp_rust::upload::UploadResponse;
use whatsapp_rust::wacore::download::{Downloadable, MediaType};
use whatsapp_rust::waproto::whatsapp as wa;

/// Unduh dan dekripsi media dari objek pesan (image/video/document/sticker).
pub async fn download_media<T: Downloadable>(
    client: &Client,
    media: &T,
) -> std::result::Result<Vec<u8>, String> {
    client
        .download(media, DownloadLimits::default())
        .await
        .map_err(|e| e.to_string())
}

pub async fn upload_sticker(
    client: &Client,
    webp: Vec<u8>,
) -> std::result::Result<UploadResponse, String> {
    client
        .upload(webp, MediaType::Sticker, Default::default())
        .await
        .map_err(|e| e.to_string())
}

pub async fn upload_video(
    client: &Client,
    mp4: Vec<u8>,
) -> std::result::Result<UploadResponse, String> {
    client
        .upload(mp4, MediaType::Video, Default::default())
        .await
        .map_err(|e| e.to_string())
}

pub async fn upload_image(
    client: &Client,
    image: Vec<u8>,
) -> std::result::Result<UploadResponse, String> {
    client
        .upload(image, MediaType::Image, Default::default())
        .await
        .map_err(|e| e.to_string())
}

/// Pesan stiker dari hasil upload. Field selain png_thumbnail BELUM
/// TERVERIFIKASI, lihat catatan di atas.
pub fn build_sticker_message(upload: &UploadResponse, is_animated: bool) -> wa::Message {
    let mut sticker = wa::message::StickerMessage::default();
    sticker.url = Some(upload.url.clone());
    sticker.direct_path = Some(upload.direct_path.clone());
    sticker.media_key = Some(upload.media_key.to_vec());
    sticker.file_enc_sha256 = Some(upload.file_enc_sha256.to_vec());
    sticker.file_sha256 = Some(upload.file_sha256.to_vec());
    sticker.file_length = Some(upload.file_length);
    sticker.media_key_timestamp = Some(upload.media_key_timestamp);
    sticker.mimetype = Some("image/webp".to_string());
    sticker.is_animated = Some(is_animated);
    let mut message = wa::Message::default();
    message.sticker_message = whatsapp_rust::protobuf::MessageField::some(sticker);
    message
}

/// Pesan GIF WhatsApp: video MP4 dengan gif_playback. Field gif_playback
/// BELUM TERVERIFIKASI, lihat catatan di atas. Jangan pernah mengirim
/// GIF mentah sebagai video, WhatsApp gagal memutarnya (bug 2026-11-11).
pub fn build_gif_message(upload: &UploadResponse) -> wa::Message {
    let mut video = wa::message::VideoMessage::default();
    video.url = Some(upload.url.clone());
    video.direct_path = Some(upload.direct_path.clone());
    video.media_key = Some(upload.media_key.to_vec());
    video.file_enc_sha256 = Some(upload.file_enc_sha256.to_vec());
    video.file_sha256 = Some(upload.file_sha256.to_vec());
    video.file_length = Some(upload.file_length);
    video.media_key_timestamp = Some(upload.media_key_timestamp);
    video.mimetype = Some("video/mp4".to_string());
    video.gif_playback = Some(true);
    let mut message = wa::Message::default();
    message.video_message = whatsapp_rust::protobuf::MessageField::some(video);
    message
}

/// Pesan gambar dengan caption, pola terverifikasi dari contoh api/upload.
/// Dipakai hasil generate `.gambar`.
pub fn build_image_message(upload: &UploadResponse, caption: &str) -> wa::Message {
    let mut image = wa::message::ImageMessage::default();
    image.url = Some(upload.url.clone());
    image.direct_path = Some(upload.direct_path.clone());
    image.media_key = Some(upload.media_key.to_vec());
    image.file_enc_sha256 = Some(upload.file_enc_sha256.to_vec());
    image.file_sha256 = Some(upload.file_sha256.to_vec());
    image.file_length = Some(upload.file_length);
    image.media_key_timestamp = Some(upload.media_key_timestamp);
    image.caption = Some(caption.to_string());
    image.mimetype = Some("image/jpeg".to_string());
    let mut message = wa::Message::default();
    message.image_message = whatsapp_rust::protobuf::MessageField::some(image);
    message
}

// Layanan .gambar yang belum diporting (butuh HTTP + kunci layanan,
// di luar whatsapp-rust): generateImage di geminiImage.js,
// enhanceGeneratePrompt/enhanceEditInstruction di imagePrompt.js, dan
// antrean Muse di imageQueue.js. Tanda tangan yang akan diisi saat
// integrasi:
//   async fn generate_image(prompt: &str) -> Result<Vec<u8>, String>
//   async fn enhance_generate_prompt(prompt: &str) -> String
//   async fn enhance_edit_instruction(instruction: &str) -> String
//   fn enqueue_gambar(...) -> Result<(), GambarEnqueueError>
// Keputusan dan seluruh teks balasannya sudah diporting di atas.

/// Ringkasan alur `.sticker` sesudah buffer sumber didapat (dari unduh
/// WhatsApp atau URL): validasi ukuran, konversi, upload, bangun pesan.
/// Pengiriman akhirnya `client.send_message(chat_jid, message)` di
/// handler, sama seperti pola api/upload.
pub async fn sticker_message_from_buffer(
    client: &Client,
    buffer: &[u8],
    is_video: bool,
    pack: &StickerPack,
) -> std::result::Result<wa::Message, String> {
    check_sticker_media_size(is_video, buffer.len())?;
    let webp = if is_video {
        video_to_sticker(buffer, pack, false)?
    } else {
        image_to_sticker(buffer, pack)?
    };
    let upload = upload_sticker(client, webp).await?;
    Ok(build_sticker_message(&upload, is_video))
}

/// Alur `.togif` sesudah buffer sumber didapat.
pub async fn gif_message_from_buffer(
    client: &Client,
    buffer: &[u8],
) -> std::result::Result<wa::Message, String> {
    if buffer.len() > MAX_TOGIF_BYTES {
        return Err("File terlalu besar (maks 50 MB).".to_string());
    }
    let mp4 = video_to_gif_mp4(buffer)?;
    let upload = upload_video(client, mp4).await?;
    Ok(build_gif_message(&upload))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_media_command_knows_aliases() {
        assert_eq!(parse_media_command(".sticker"), Some("sticker"));
        assert_eq!(parse_media_command(".s"), Some("sticker"));
        assert_eq!(parse_media_command(".stiker"), Some("sticker"));
        assert_eq!(parse_media_command(".sgif"), Some("sticker"));
        assert_eq!(parse_media_command(".autosticker"), Some("autostiker"));
        assert_eq!(parse_media_command(".gif"), Some("togif"));
        assert_eq!(parse_media_command(".gifkan"), Some("togif"));
        assert_eq!(parse_media_command(".gen kucing"), Some("gambar"));
        assert_eq!(parse_media_command(".buatin kucing"), Some("gambar"));
        assert_eq!(parse_media_command("sticker"), None);
        assert_eq!(parse_media_command(".ping"), None);
    }

    #[test]
    fn command_args_strips_command_name() {
        assert_eq!(command_args(".sticker Pack | Author"), "Pack | Author");
        assert_eq!(command_args(".s"), "");
        assert_eq!(command_args(".gambar kucing oren"), "kucing oren");
    }

    #[test]
    fn sticker_pack_defaults_and_parsing() {
        let p = parse_sticker_pack("", Some("Rani"));
        assert_eq!(p.packname, "CLARYN BOT ✨");
        assert_eq!(p.author, "Rani");
        let p = parse_sticker_pack("", None);
        assert_eq!(p.author, "Musa Abdul");
        let p = parse_sticker_pack("Claryn Pack | Musa", Some("Rani"));
        assert_eq!(p.packname, "Claryn Pack");
        assert_eq!(p.author, "Musa");
        let p = parse_sticker_pack("Pack Saja", Some("Rani"));
        assert_eq!(p.packname, "Pack Saja");
        assert_eq!(p.author, "Rani");
        // Token URL dibuang, sisa sesudah | kedua dibuang seperti JS.
        let p = parse_sticker_pack("https://x.test/a.jpg Pack | A | B", None);
        assert_eq!(p.packname, "Pack");
        assert_eq!(p.author, "A");
    }

    #[test]
    fn sticker_exif_json_matches_js() {
        let pack = StickerPack {
            packname: "CLARYN BOT ✨".into(),
            author: "Musa Abdul".into(),
        };
        assert_eq!(
            sticker_exif_json(&pack),
            "{\"sticker-pack-id\":\"com.claryn.sticker\",\"sticker-pack-name\":\"CLARYN BOT ✨\",\"sticker-pack-publisher\":\"Musa Abdul\",\"emojis\":[\"✨\",\"🌸\"]}"
        );
    }

    fn fake_webp(chunk: &[u8; 4], payload_len: usize) -> Vec<u8> {
        let mut v = Vec::new();
        v.extend_from_slice(b"RIFF");
        v.extend_from_slice(&((4 + 8 + payload_len) as u32).to_le_bytes());
        v.extend_from_slice(b"WEBP");
        v.extend_from_slice(chunk);
        v.extend_from_slice(&(payload_len as u32).to_le_bytes());
        v.extend(std::iter::repeat_n(0xAB, payload_len));
        v
    }

    #[test]
    fn add_exif_wraps_simple_webp_in_vp8x() {
        let pack = StickerPack {
            packname: "P".into(),
            author: "A".into(),
        };
        let webp = fake_webp(b"VP8L", 10);
        let out = add_sticker_exif(&webp, &pack);
        assert_eq!(&out[0..4], b"RIFF");
        assert_eq!(&out[8..12], b"WEBP");
        assert_eq!(&out[12..16], b"VP8X");
        assert_eq!(out[20], 0x08);
        assert_eq!(&out[30..34], b"EXIF");
        // Chunk asli tetap ada sesudah EXIF.
        assert!(out.windows(4).any(|w| w == b"VP8L"));
        // Ukuran RIFF konsisten dengan panjang file.
        let riff_size = u32::from_le_bytes(out[4..8].try_into().unwrap()) as usize;
        assert_eq!(riff_size + 8, out.len());
    }

    #[test]
    fn add_exif_inserts_into_vp8x_and_sets_flag() {
        let pack = StickerPack {
            packname: "P".into(),
            author: "A".into(),
        };
        // VP8X 10 byte payload + frame chunk sesudahnya.
        let mut webp = fake_webp(b"VP8X", 10);
        webp.extend_from_slice(b"ANIM");
        webp.extend_from_slice(&[0u8; 8]);
        let out = add_sticker_exif(&webp, &pack);
        assert_eq!(&out[12..16], b"VP8X");
        assert_eq!(out[20] & 0x08, 0x08);
        assert_eq!(&out[30..34], b"EXIF");
        assert!(out.windows(4).any(|w| w == b"ANIM"));
    }

    #[test]
    fn add_exif_leaves_unknown_or_short_buffer_alone() {
        let pack = StickerPack {
            packname: "P".into(),
            author: "A".into(),
        };
        let webp = fake_webp(b"XXXX", 10);
        assert_eq!(add_sticker_exif(&webp, &pack), webp);
        assert_eq!(add_sticker_exif(b"RIFF", &pack), b"RIFF".to_vec());
    }

    #[test]
    fn sniff_ext_matches_js() {
        assert_eq!(sniff_ext(b"RIFF\x00\x00\x00\x00WEBPxxxx"), "webp");
        assert_eq!(sniff_ext(b"\x00\x00\x00\x18ftypmp42xxxx"), "mp4");
        assert_eq!(
            sniff_ext(&[0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0, 0, 0, 0, 0]),
            "webm"
        );
        assert_eq!(sniff_ext(b"GIF89a123456"), "gif");
        assert_eq!(sniff_ext(b"pendek"), "bin");
    }

    #[test]
    fn sticker_url_validation_errors_match_js() {
        assert_eq!(
            validate_sticker_url_download(404, "image/jpeg", 0, 10).unwrap_err(),
            "Gagal unduh link (HTTP 404)."
        );
        assert_eq!(
            validate_sticker_url_download(200, "text/html", 0, 10).unwrap_err(),
            "Link itu bukan gambar/video (tipe: text/html)."
        );
        assert_eq!(
            validate_sticker_url_download(200, "image/jpeg", MAX_IMAGE_BYTES + 1, 10).unwrap_err(),
            "File di link terlalu besar (maks 10 MB gambar)."
        );
        assert_eq!(
            validate_sticker_url_download(200, "video/mp4", 0, MAX_VIDEO_BYTES + 1).unwrap_err(),
            "Video di link terlalu besar (maks 50 MB)."
        );
        assert_eq!(
            validate_sticker_url_download(200, "image/png", 0, 0).unwrap_err(),
            "File di link kosong."
        );
        assert!(validate_sticker_url_download(200, "video/mp4", 0, 100).unwrap());
        assert!(!validate_sticker_url_download(200, "image/png", 0, 100).unwrap());
    }

    #[test]
    fn togif_url_validation_errors_match_js() {
        assert_eq!(
            validate_togif_url_download(200, "image/png", 0, 10).unwrap_err(),
            "Link itu bukan video/GIF (tipe: image/png)."
        );
        assert!(validate_togif_url_download(200, "image/webp", 0, 10).is_ok());
        assert!(validate_togif_url_download(200, "video/mp4", 0, 10).is_ok());
        assert_eq!(
            validate_togif_url_download(200, "video/mp4", MAX_TOGIF_BYTES + 1, 10).unwrap_err(),
            "File di link terlalu besar (maks 50 MB)."
        );
    }

    #[test]
    fn sticker_media_size_errors_match_js() {
        assert_eq!(
            check_sticker_media_size(false, 0).unwrap_err(),
            "Gagal mengunduh file media."
        );
        assert_eq!(
            check_sticker_media_size(false, MAX_IMAGE_BYTES + 1).unwrap_err(),
            "Gambar terlalu besar (maks 10 MB)."
        );
        assert_eq!(
            check_sticker_media_size(true, MAX_VIDEO_BYTES + 1).unwrap_err(),
            "Video terlalu besar (maks 50 MB)."
        );
        assert!(check_sticker_media_size(true, 1024).is_ok());
    }

    #[test]
    fn help_and_error_texts_keep_js_wording() {
        let help = sticker_help(Some("Rani"));
        assert!(help.contains("Format belum sesuai, kak!"));
        assert!(help.contains(".s Claryn Pack | Rani"));
        assert!(help.contains(FOOTER));
        assert!(togif_help().contains("GIF diambil dari 10 detik pertama, maks 480px."));
        assert_eq!(
            sticker_error_reply(""),
            "⚠️ *Aduh, maaf kak!*\nGagal membuat stiker:\n_Terjadi kesalahan saat memproses stiker_"
        );
        assert_eq!(
            togif_error_reply("File terlalu besar (maks 50 MB)."),
            "⚠️ *Aduh, maaf kak!*\nGagal membuat GIF:\n_File terlalu besar (maks 50 MB)._"
        );
    }

    #[test]
    fn autostiker_args_and_replies_match_js() {
        assert_eq!(parse_autostiker_arg("on"), AutoStikerArg::On);
        assert_eq!(parse_autostiker_arg(" AKTIF "), AutoStikerArg::On);
        assert_eq!(parse_autostiker_arg("mati"), AutoStikerArg::Off);
        assert_eq!(parse_autostiker_arg(""), AutoStikerArg::Status);
        assert_eq!(
            autostiker_where(true, Some("Kelas 2IA13")),
            "grup *Kelas 2IA13*"
        );
        assert_eq!(autostiker_where(true, None), "grup *ini*");
        assert_eq!(autostiker_where(false, None), "chat pribadi ini");
        let on = autostiker_on_reply("grup *Kelas*", true);
        assert!(on.contains("AUTO-STIKER AKTIF"));
        assert!(on.contains("semua member"));
        let status = autostiker_status_reply("chat pribadi ini", false);
        assert!(status.contains("MATI ❌"));
        assert!(status.contains("Video maks 30 detik, foto maks 10 MB."));
    }

    #[test]
    fn autostiker_state_roundtrips_json_file() {
        let path = tmp_path("autostiker-test", "json");
        let state = AutoStickerState::new(path.clone());
        assert!(!state.is_on("62811@s.whatsapp.net"));
        state.set("62811@s.whatsapp.net", true);
        state.set("120363@g.us", true);
        assert!(state.is_on("62811@s.whatsapp.net"));
        assert!(state.is_on("120363@g.us"));
        state.set("62811@s.whatsapp.net", false);
        assert!(!state.is_on("62811@s.whatsapp.net"));
        assert!(state.is_on("120363@g.us"));
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn auto_sticker_hook_skip_rules_match_js() {
        let base = |enabled, from_me, jid, ty, body, kind, secs| {
            auto_sticker_should_convert(enabled, from_me, jid, ty, body, kind, secs)
        };
        assert!(base(
            true,
            false,
            "62811@s.whatsapp.net",
            "imageMessage",
            "",
            MediaKind::Image,
            None
        ));
        assert!(!base(
            false,
            false,
            "62811@s.whatsapp.net",
            "imageMessage",
            "",
            MediaKind::Image,
            None
        ));
        assert!(!base(
            true,
            true,
            "62811@s.whatsapp.net",
            "imageMessage",
            "",
            MediaKind::Image,
            None
        ));
        assert!(!base(
            true,
            false,
            "status@broadcast",
            "imageMessage",
            "",
            MediaKind::Image,
            None
        ));
        assert!(!base(
            true,
            false,
            "62811@s.whatsapp.net",
            "stickerMessage",
            "",
            MediaKind::Other,
            None
        ));
        assert!(!base(
            true,
            false,
            "62811@s.whatsapp.net",
            "imageMessage",
            ".stiker",
            MediaKind::Image,
            None
        ));
        assert!(base(
            true,
            false,
            "62811@s.whatsapp.net",
            "videoMessage",
            "",
            MediaKind::Video,
            Some(30)
        ));
        assert!(!base(
            true,
            false,
            "62811@s.whatsapp.net",
            "videoMessage",
            "",
            MediaKind::Video,
            Some(31)
        ));
    }

    #[test]
    fn gambar_decision_order_matches_js() {
        assert_eq!(gambar_action("", false), GambarAction::Help);
        assert_eq!(gambar_action("", true), GambarAction::AskEditInstruction);
        assert_eq!(gambar_action("kucing", false), GambarAction::Generate);
        assert_eq!(gambar_action("ubah jadi anime", true), GambarAction::Edit);
        let long = "a".repeat(GAMBAR_MAX_PROMPT + 1);
        assert_eq!(gambar_action(&long, false), GambarAction::PromptTooLong);
        assert_eq!(gambar_action(&long, true), GambarAction::PromptTooLong);
    }

    #[test]
    fn gambar_texts_keep_js_wording() {
        assert!(gambar_help().contains("Maks 3 foto antre per chat"));
        assert!(gambar_help().contains(".gambar kucing oren pakai syal merah"));
        assert_eq!(
            gambar_prompt_too_long_reply(),
            "⚠️ Deskripsinya kepanjangan, Sayang — maks 500 karakter ya."
        );
        assert!(gambar_generate_caption("kucing").contains("Dibuat via Gemini ⚡"));
        let long = "a".repeat(130);
        let short = short_prompt(&long);
        assert_eq!(short.chars().count(), 121);
        assert!(short.ends_with('…'));
        assert_eq!(short_prompt("kucing"), "kucing");
    }

    #[test]
    fn ffmpeg_arg_builders_match_js() {
        assert_eq!(
            sticker_video_filter(false, 15),
            "scale=512:512:force_original_aspect_ratio=decrease,fps=15,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000"
        );
        assert_eq!(
            sticker_video_filter(true, 10),
            "scale=512:512:force_original_aspect_ratio=increase,crop=512:512,fps=10"
        );
        let args = gif_mp4_ffmpeg_args(Path::new("in.mp4"), Path::new("out.mp4"), 480, 15);
        assert!(args
            .iter()
            .any(|a| a == "fps=15,scale=480:-2:flags=lanczos"));
        assert!(args.iter().any(|a| a == "libx264"));
        assert!(args.iter().any(|a| a == "+faststart"));
    }
}
