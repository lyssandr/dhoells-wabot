//! Empat command uji coba, diporting dari `src/commands/` versi JavaScript.
//! Teks balasan disamakan kata per kata dengan aslinya supaya pengguna
//! tidak merasakan beda. Fungsi di sini murni (masukan jadi teks) supaya
//! bisa dites tanpa koneksi WhatsApp.

use crate::bank::{fmt, wait_text, Bank, ClaimOutcome, CLAIM_BROKE_COOLDOWN_MS, CLAIM_COOLDOWN_MS};
use crate::timefmt::{format_uptime, wib_clock};
use anyhow::Result;

pub const PREFIX: &str = ".";
pub const FOOTER: &str = "✨ Claryn AI • Virtual Assistant 2026 ✨";

/// Nama command dari teks pesan, atau None kalau bukan command.
/// Prefix dan alias sama dengan versi JS.
pub fn parse_command(text: &str) -> Option<&'static str> {
    let body = text.strip_prefix(PREFIX)?.trim_start();
    let name = body.split_whitespace().next()?.to_ascii_lowercase();
    match name.as_str() {
        "ping" | "speed" | "status" | "botstatus" => Some("ping"),
        "koin" | "saldo" | "balance" => Some("koin"),
        "klaim" | "claim" | "daily" => Some("klaim"),
        "topkoin" | "top" | "leaderboard" => Some("topkoin"),
        _ => None,
    }
}

/// `.ping` — porting ping.js. Bedanya dari JS: baris runtime menulis
/// engine Rust (bukan Node.js) dan tombol interaktif belum dipakai,
/// jadi yang dikirim jalur teks yang di JS pun jadi fallback-nya.
pub fn ping_reply(latency_ms: i64, uptime_seconds: f64) -> String {
    let (rss_mb, used_mb, total_mb) = memory_stats_mb();
    let used_percent = if total_mb > 0 {
        (used_mb as f64 / total_mb as f64 * 100.0).round() as i64
    } else {
        0
    };
    format!(
        "╔════════════════════════════════════╗\n   ✧ ✦  Ｓ Ｅ Ｒ Ｖ Ｅ Ｒ  Ｓ Ｔ Ａ Ｔ Ｓ  ✦ ✧\n   « Claryn High Performance Engine »\n╚════════════════════════════════════╝\n\n╭─「 ⚡ ＰＥＲＦＯＲＭＡＮＣＥ 」\n│ ⭔ 📶 *Kecepatan Respon:* ~{latency_ms} ms\n│ ⭔ ⏱️ *Aktif Sejak:* {}\n│ ⭔ 🕒 *Waktu Server:* {} WIB\n│ ⭔ 🟢 *Status:* Prima & Siap Melayani\n╰───────────────────────────\n\n╭─「 💻 ＳＰＥＳＩＦＩＫＡＳＩ  ＳＩＳＴＥＭ 」\n│ ⭔ 💾 *RAM Bot (RSS):* {rss_mb} MB\n│ ⭔ 🖥️ *RAM Server:* {used_mb} MB / {total_mb} MB ({used_percent}%)\n│ ⭔ ⚙️ *Platform OS:* {} ({})\n│ ⭔ 🧠 *Engine:* Rust (whatsapp-rust)\n╰───────────────────────────\n\n{FOOTER}",
        format_uptime(uptime_seconds),
        wib_clock(),
        std::env::consts::OS,
        std::env::consts::ARCH,
    )
}

/// `.koin` — porting koin.js.
pub fn koin_reply(
    bank: &Bank,
    sender: &str,
    sender_name: Option<&str>,
    now_ms: i64,
) -> Result<String> {
    let u = bank.get_user(sender, sender_name)?;
    let cooldown = if u.coins < 100 {
        CLAIM_BROKE_COOLDOWN_MS
    } else {
        CLAIM_COOLDOWN_MS
    };
    let wait = cooldown - (now_ms - u.last_claim_ms);
    let claim_line = if wait > 0 {
        format!("Klaim harian: tersedia dalam {}", wait_text(wait))
    } else {
        "Klaim harian: tersedia — ketik .klaim".to_string()
    };
    Ok(format!(
        "🪙 *Saldo Koin*\n\nSaldo: *{}* koin\nTotal main: {} game · total taruhan: {} · total menang: {}\n\n{claim_line}\nMain di kasino: ketik .kasino",
        fmt(u.coins),
        u.played,
        fmt(u.bet),
        fmt(u.won),
    ))
}

/// `.klaim` — porting klaim.js.
pub fn klaim_reply(
    bank: &Bank,
    sender: &str,
    sender_name: Option<&str>,
    now_ms: i64,
) -> Result<String> {
    let mut u = bank.get_user(sender, sender_name)?;
    match bank.claim(&mut u, now_ms)? {
        ClaimOutcome::Cooldown { wait_ms } => Ok(format!(
            "⏳ Klaim harian sudah diambil.\n\nCoba lagi dalam *{}*.\nSaldo kamu sekarang: *{}* koin.",
            wait_text(wait_ms),
            fmt(u.coins),
        )),
        ClaimOutcome::Ok { amount } => Ok(format!(
            "🎁 *Klaim Harian Berhasil!*\n\n+{} koin masuk.\nSaldo kamu sekarang: *{}* koin.\n\nKlaim berikutnya besok. Selamat main di kasino — ketik .kasino",
            fmt(amount),
            fmt(u.coins),
        )),
    }
}

/// `.topkoin` — porting topkoin.js.
pub fn topkoin_reply(bank: &Bank) -> Result<String> {
    let list = bank.top(5)?;
    if list.is_empty() {
        return Ok("🏆 Belum ada pemain kasino. Jadilah yang pertama — ketik .kasino".to_string());
    }
    let medals = ["🥇", "🥈", "🥉", "4.", "5."];
    let lines: Vec<String> = list
        .iter()
        .enumerate()
        .map(|(i, t)| {
            format!(
                "{} {} — *{}* koin ({} game)",
                medals[i],
                t.name,
                fmt(t.coins),
                t.played
            )
        })
        .collect();
    Ok(format!(
        "🏆 *Pemain Terkaya — Kasino*\n\n{}\n\nCek saldomu: .koin · main: .kasino",
        lines.join("\n")
    ))
}

/// (RSS proses, RAM terpakai, RAM total) dalam MB dari /proc, padanan
/// `process.memoryUsage().rss`, `os.freemem()`, `os.totalmem()` di ping.js.
fn memory_stats_mb() -> (i64, i64, i64) {
    let rss_kb = read_proc_kb("/proc/self/status", "VmRSS:").unwrap_or(0);
    let total_kb = read_proc_kb("/proc/meminfo", "MemTotal:").unwrap_or(0);
    let free_kb = read_proc_kb("/proc/meminfo", "MemFree:").unwrap_or(0);
    let to_mb = |kb: i64| (kb as f64 / 1024.0).round() as i64;
    (to_mb(rss_kb), to_mb(total_kb - free_kb), to_mb(total_kb))
}

fn read_proc_kb(path: &str, key: &str) -> Option<i64> {
    let content = std::fs::read_to_string(path).ok()?;
    for line in content.lines() {
        if let Some(rest) = line.strip_prefix(key) {
            return rest.split_whitespace().next()?.parse().ok();
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_command_knows_prefix_and_aliases() {
        assert_eq!(parse_command(".ping"), Some("ping"));
        assert_eq!(parse_command(".speed"), Some("ping"));
        assert_eq!(parse_command(".saldo"), Some("koin"));
        assert_eq!(parse_command(".daily"), Some("klaim"));
        assert_eq!(parse_command(".leaderboard"), Some("topkoin"));
        assert_eq!(parse_command("ping"), None);
        assert_eq!(parse_command(".menu"), None);
        assert_eq!(parse_command("halo"), None);
    }

    #[test]
    fn ping_reply_keeps_js_layout() {
        let text = ping_reply(12, 125.0);
        assert!(text.contains("*Kecepatan Respon:* ~12 ms"));
        assert!(text.contains("*Aktif Sejak:* 2m 5s"));
        assert!(text.contains(FOOTER));
    }
}
