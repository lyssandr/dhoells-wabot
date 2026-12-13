//! Command info, diporting dari `src/commands/menu.js`, `owner.js`,
//! `badge.js`, dan `link.js` versi JavaScript.
//!
//! Sama seperti `commands.rs`, fungsi di sini murni: masukan jadi teks
//! atau struktur data, supaya bisa dites tanpa koneksi WhatsApp. Bagian
//! yang di JS berupa pengiriman khusus (tombol interaktif, gambar header,
//! audio tema, kartu kontak, unduhan stiker, reaction) tidak dikirim dari
//! sini; datanya dibentuk persis seperti aslinya supaya lapisan integrasi
//! tinggal mengirimnya, dan jalur teksnya tetap tersedia penuh.

// Permukaan API diporting mendahului wiring live (tombol, media quote);
// dead_code di modul ini disengaja sampai jalur itu terhubung.
#![allow(dead_code)]
use crate::commands::{FOOTER, PREFIX};
use crate::timefmt::format_uptime;
use chrono::{Datelike, Timelike, Utc};
use chrono_tz::Asia::Jakarta;

// ---------------------------------------------------------------- parsing

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedInfoCommand {
    /// Nama kanonis: "menu", "owner", "badge", atau "link".
    pub name: &'static str,
    /// Kata yang benar-benar diketik pengguna, huruf kecil. Penting untuk
    /// badge: `.badgerealtime` dan `.badge` beda perilaku di JS.
    pub used: String,
    pub args: Vec<String>,
}

/// Parsing command info. Prefix dan alias sama dengan versi JS, termasuk
/// alias kosong di menu.js: pesan "." saja membuka menu.
pub fn parse_info_command(text: &str) -> Option<ParsedInfoCommand> {
    let body = text.strip_prefix(PREFIX)?;
    let mut parts = body.split_whitespace();
    let used = parts.next().unwrap_or("").to_ascii_lowercase();
    let name = match used.as_str() {
        "" | "menu" | "help" | "start" | "allmenu" => "menu",
        "owner" | "creator" | "developer" | "pemilik" => "owner",
        "badge" | "badgerealtime" => "badge",
        "link" | "links" | "web" | "uglink" | "grupwa" | "linkgrup" => "link",
        _ => return None,
    };
    Some(ParsedInfoCommand {
        name,
        used,
        args: parts.map(str::to_string).collect(),
    })
}

// ------------------------------------------------------------------- menu

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MenuRow {
    pub header: String,
    pub title: String,
    pub description: String,
    /// Command yang dijalankan saat baris dipilih, sudah termasuk prefix.
    pub id: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MenuSection {
    pub title: String,
    pub rows: Vec<MenuRow>,
}

/// Tombol interaktif persis seperti yang dibangun menu.js, owner.js, dan
/// link.js (`name` + `buttonParamsJson` di JS). Pengirimannya urusan
/// lapisan integrasi; di sini datanya saja.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum InfoButton {
    SingleSelect {
        title: String,
        sections: Vec<MenuSection>,
    },
    QuickReply {
        display_text: String,
        id: String,
    },
    CtaUrl {
        display_text: String,
        url: String,
    },
}

fn row(header: &str, title: &str, description: &str, command: &str) -> MenuRow {
    MenuRow {
        header: header.to_string(),
        title: title.to_string(),
        description: description.to_string(),
        id: format!("{PREFIX}{command}"),
    }
}

fn section(title: &str, rows: Vec<MenuRow>) -> MenuSection {
    MenuSection {
        title: title.to_string(),
        rows,
    }
}

/// Seluruh seksi dropdown menu, sama persis dengan `singleSelectSections`
/// di menu.js. Seksi DHOX hanya ditambah untuk owner.
pub fn menu_sections(is_owner: bool) -> Vec<MenuSection> {
    let mut sections = vec![
        section(
            "📚 Jadwal & Perkuliahan",
            vec![
                row(
                    "⏱️ Jadwal Sekarang",
                    "Cek Kuliah Aktif Jam Ini",
                    "Lihat matkul yang sedang berjalan & berikutnya",
                    "jadwal sekarang",
                ),
                row(
                    "🔔 Auto Notifikasi",
                    "Status Pengingat Kuliah",
                    "Auto-Notif H-30m, H-15m & saat mulai kelas",
                    "notif",
                ),
                row(
                    "🏫 Jadwal Lengkap Kelas",
                    "Pilih Kelas (2IA13, 2IA14, 2IA15)",
                    "Lihat jadwal lengkap mingguan perkuliahan",
                    "jadwal",
                ),
                row(
                    "🔬 Jadwal Lab Informatika",
                    "Praktikum Lab J322, J1, & Online",
                    "Jadwal praktikum lab informatika Gunadarma",
                    "jadwal lab",
                ),
                row(
                    "💻 Big Data DGX A-100",
                    "Status Moda Big Data",
                    "Hands-On DGX A-100 vs Self-Study",
                    "jadwal bigdata",
                ),
                row(
                    "📚 Jadwal Kursus LEPKOM",
                    "Kursus LEPKOM Web Programming",
                    "Jadwal kursus LEPKOM 2IA13, 2IA14, 2IA15",
                    "jadwal lepkom",
                ),
                row(
                    "📚 RPS Semester 3",
                    "RPS Semua Matkul (2IA13/14/15)",
                    "Rencana Pembelajaran Semester resmi Gunadarma",
                    "rps",
                ),
            ],
        ),
        section(
            "✉️ Temporary Email & Keamanan",
            vec![
                row(
                    "📬 Status Temp Mail",
                    "Cek Alamat Email Aktif",
                    "Cek email sementara aktif sesi kamu",
                    "tempmail",
                ),
                row(
                    "🔄 Buat Email Baru",
                    "Email Baru + Password Super Kuat",
                    "Generate email acak & password CSPRNG",
                    "tempmail new",
                ),
                row(
                    "📥 Kotak Masuk / OTP",
                    "Cek Kotak Masuk Surat",
                    "Ambil kode verifikasi OTP / isi surat",
                    "tempmail inbox",
                ),
                row(
                    "🔐 Password Generator",
                    "Password Kuat CSPRNG",
                    "Generate password acak tingkat militer",
                    "password 24",
                ),
            ],
        ),
        section(
            "🤖 Claryn AI Assistant",
            vec![
                row(
                    "👤 Profil Memori AI",
                    "Cek Memori Personal",
                    "Lihat data & preferensi yang diingat Claryn",
                    "claryn profil",
                ),
                row(
                    "🌤️ Cuaca Tambun Selatan",
                    "Cuaca Real-Time Tambun Selatan",
                    "Suhu & cuaca Bekasi Tambun Selatan",
                    "claryn cuaca tambun selatan bekasi",
                ),
                row(
                    "🌤️ Cuaca Kalimalang",
                    "Cuaca Real-Time Kalimalang",
                    "Suhu & cuaca Kalimalang Bekasi",
                    "claryn cuaca kalimalang bekasi",
                ),
                row(
                    "🧠 Auto-Improve Claryn",
                    "Log Peningkatan AI",
                    "Cek wawasan pembelajaran sistem Claryn",
                    "claryn improve",
                ),
                row(
                    "🧹 Reset Percakapan AI",
                    "Bersihkan Sesi Chat",
                    "Reset ingatan percakapan sesi ini",
                    "claryn reset",
                ),
                row(
                    "🎙️ Voice Note Claryn",
                    "Tanya Dijawab Voice Note",
                    ".vn <pertanyaan> — jawaban dikirim sebagai VN",
                    "vn",
                ),
            ],
        ),
        section(
            "🎮 Hiburan & Musik",
            vec![
                row(
                    "🎮 Game UNO vs AI",
                    "Main UNO Lawan AI",
                    "UNO interaktif 3 mode: Klasik, No Mercy, Flip",
                    "uno",
                ),
                row(
                    "🎵 Pemutar Musik Rich",
                    "Putar Lagu + Lirik Karaoke",
                    "Lagu bunyi di kartu + lirik sinkron",
                    "play2",
                ),
                row(
                    "👑 Reaction VIP Channel",
                    "Reaction VIP Saluran WA",
                    "Kirim reaction ke postingan channel WA",
                    "rch",
                ),
                row(
                    "🏅 Badge Realtime",
                    "Badge Realtime (Owner)",
                    "Reaction stiker otomatis di tiap pesan masuk",
                    "badge",
                ),
                row(
                    "🥛 Tebak Gelas Cari Kunci",
                    "Cari Kunci di Gelas",
                    "1 kunci di bawah 1 dari 4 gelas — temukan!",
                    "gelas",
                ),
            ],
        ),
        section(
            "🎨 Stiker & GIF",
            vec![
                row(
                    "🖼️ Stiker Otomatis",
                    "Foto/Video Jadi Stiker",
                    "Kirim foto/video + caption .stiker, atau balas foto",
                    "stiker",
                ),
                row(
                    "🎞️ Video ke GIF",
                    "Video/Stiker Jadi GIF",
                    "Balas video atau stiker animasi dengan .togif",
                    "togif",
                ),
                row(
                    "🎬 Stiker Bergerak",
                    "Video/GIF Jadi Stiker Bergerak",
                    "Balas video atau GIF dengan .stikergerak",
                    "stikergerak",
                ),
                row(
                    "🎨 Generate Foto",
                    "Minta Claryn Buatkan Foto",
                    ".gambar <deskripsi> — buat foto baru via Gemini ⚡ (~30 detik)",
                    "gambar",
                ),
                row(
                    "✏️ Edit Foto",
                    "Edit Foto Balasan",
                    ".edit <instruksi> — balas foto untuk diedit (~1-2 menit)",
                    "edit",
                ),
            ],
        ),
        section(
            "🎬 Video Jernih",
            vec![
                row(
                    "✨ Jernihkan Video",
                    "Video Jadi Jernih & HD",
                    "Balas video dengan .jernih — denoise + tajam + 720p",
                    "jernih",
                ),
                row(
                    "🌊 Haluskan Video",
                    "Gerakan Jadi Halus 60fps",
                    "Balas video dengan .smooth — jernih + interpolasi 60fps",
                    "smooth",
                ),
            ],
        ),
        section(
            "⬇️ Download Video",
            vec![row(
                "⬇️ Download IG / TikTok / YT",
                "Download Video dari Link",
                ".dl <link> — Instagram, TikTok, YouTube (maks 45 MB)",
                "dl",
            )],
        ),
        section(
            "🎰 Kasino",
            vec![
                row(
                    "🎰 Lobi Kasino",
                    "Lobi Kasino",
                    "Saldo, daftar game & pemain terkaya",
                    "kasino",
                ),
                row(
                    "🎰 Slot Machine",
                    "Main Slot",
                    "3 reel · hadiah sampai 100×",
                    "slot",
                ),
                row(
                    "🎡 Roulette",
                    "Main Roulette",
                    "Merah/hitam 2× · angka tepat 36×",
                    "rolet",
                ),
                row(
                    "🎲 Dadu 3D",
                    "Main Dadu",
                    "Besar/kecil 2× · angka tepat 6×",
                    "dadu",
                ),
                row(
                    "🪙 Saldo Koin",
                    "Cek Saldo Koin",
                    "Saldo & statistik kasino kamu",
                    "koin",
                ),
                row(
                    "🎁 Klaim Harian",
                    "Klaim 1.000 Koin",
                    "Klaim harian kasino (24 jam)",
                    "klaim",
                ),
                row(
                    "🏆 Pemain Terkaya",
                    "Leaderboard Kasino",
                    "5 pemain dengan koin terbanyak",
                    "topkoin",
                ),
            ],
        ),
        section(
            "⚙️ Utilitas & Status Sistem",
            vec![
                row(
                    "🚀 Speed Test & Ping",
                    "Cek Kecepatan Bot",
                    "Cek latency respon & performa server",
                    "ping",
                ),
                row(
                    "👑 Kontak Owner",
                    "Informasi Pengembang",
                    "Hubungi kontak resmi owner Claryn",
                    "owner",
                ),
                row(
                    "🎵 Lagu SPIRITS WAKE UP",
                    "Putar SPIRITS WAKE UP",
                    "Kirim lagu SPIRITS WAKE UP — RAMA SPIRITS",
                    "lagu",
                ),
            ],
        ),
    ];

    // Seksi DHOX, hanya owner (perintah user 2026-11-25 di menu.js).
    if is_owner {
        sections.push(section(
            "👻 DHOX — Owner Only",
            vec![
                row(
                    "👻 Mode DHOX",
                    "Buka Menu DHOX",
                    "Foto Mawen + SPIRITS WAKE UP + Sherlock OSINT",
                    "dhox",
                ),
                row(
                    "🔍 Sherlock OSINT",
                    "Lacak Username 400+ Situs",
                    "Ketik .sherlock <username> — hasil dikirim otomatis",
                    "sherlock",
                ),
            ],
        ));
    }
    sections
}

/// Barisan tombol di bawah dropdown, sama persis dengan `buttons` di
/// menu.js. Tombol DHOX hanya untuk owner.
pub fn menu_buttons(is_owner: bool) -> Vec<InfoButton> {
    let mut buttons = vec![InfoButton::SingleSelect {
        title: "📋 MENU LENGKAP".to_string(),
        sections: menu_sections(is_owner),
    }];
    if is_owner {
        buttons.push(InfoButton::QuickReply {
            display_text: "👻 DHOX Mode".to_string(),
            id: format!("{PREFIX}dhox"),
        });
    }
    buttons.push(InfoButton::QuickReply {
        display_text: "⏱️ Jadwal Sekarang".to_string(),
        id: format!("{PREFIX}jadwal sekarang"),
    });
    buttons.push(InfoButton::QuickReply {
        display_text: "🔔 Status Notif".to_string(),
        id: format!("{PREFIX}notif"),
    });
    buttons.push(InfoButton::QuickReply {
        display_text: "✉️ Temp Mail".to_string(),
        id: format!("{PREFIX}tempmail"),
    });
    buttons.push(InfoButton::CtaUrl {
        display_text: "🌐 Portal BAAK UG".to_string(),
        url: "https://baak.gunadarma.ac.id".to_string(),
    });
    buttons
}

// ------------------------------------------------------- panel status VPS

fn fmt_gb(bytes: f64) -> String {
    format!("{:.1}", bytes / 1024.0 / 1024.0 / 1024.0)
}

/// Panel status VPS untuk sapaan awal menu, porting `getVpsStatus` di
/// menu.js. Murni supaya bisa dites; `disk` berupa (terpakai, total) byte
/// dan barisnya dilewati kalau None, sama seperti try/catch statfs di JS.
#[allow(clippy::too_many_arguments)]
pub fn vps_status_text(
    hostname: &str,
    os_uptime_sec: f64,
    used_mem_bytes: f64,
    total_mem_bytes: f64,
    cpu_count: usize,
    load1: f64,
    disk: Option<(f64, f64)>,
    bot_uptime_sec: f64,
) -> String {
    let mem_pct = if total_mem_bytes > 0.0 {
        (used_mem_bytes / total_mem_bytes * 100.0).round() as i64
    } else {
        0
    };
    let mut lines = vec![
        "🖥️ *VPS STATUS*".to_string(),
        format!("├ Host: {hostname}"),
        format!("├ Uptime: {}", format_uptime(os_uptime_sec)),
        format!(
            "├ RAM: {}/{} GB ({mem_pct}%)",
            fmt_gb(used_mem_bytes),
            fmt_gb(total_mem_bytes)
        ),
        format!("├ CPU: {cpu_count} core • Load {load1:.2}"),
    ];
    if let Some((used, total)) = disk {
        let pct = if total > 0.0 {
            (used / total * 100.0).round() as i64
        } else {
            0
        };
        lines.push(format!(
            "├ Disk: {}/{} GB ({pct}%)",
            fmt_gb(used),
            fmt_gb(total)
        ));
    }
    lines.push(format!("└ Bot aktif: {}", format_uptime(bot_uptime_sec)));
    lines.join("\n")
}

/// Panel status VPS dari /proc. Baris disk dilewati: statfs butuh syscall
/// statvfs (crate libc), dan JS pun melewati baris ini kalau statfs gagal.
pub fn vps_status(bot_uptime_sec: f64) -> String {
    let hostname = std::fs::read_to_string("/proc/sys/kernel/hostname")
        .map(|s| s.trim().to_string())
        .unwrap_or_else(|_| "-".to_string());
    let os_uptime_sec = std::fs::read_to_string("/proc/uptime")
        .ok()
        .and_then(|s| s.split_whitespace().next()?.parse::<f64>().ok())
        .unwrap_or(0.0);
    let meminfo = std::fs::read_to_string("/proc/meminfo").unwrap_or_default();
    let mem_kb = |key: &str| -> f64 {
        meminfo
            .lines()
            .find_map(|line| line.strip_prefix(key))
            .and_then(|rest| rest.split_whitespace().next())
            .and_then(|v| v.parse::<f64>().ok())
            .unwrap_or(0.0)
    };
    let total_mem = mem_kb("MemTotal:") * 1024.0;
    let free_mem = mem_kb("MemFree:") * 1024.0;
    let load1 = std::fs::read_to_string("/proc/loadavg")
        .ok()
        .and_then(|s| s.split_whitespace().next()?.parse::<f64>().ok())
        .unwrap_or(0.0);
    let cpu_count = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(1);
    vps_status_text(
        &hostname,
        os_uptime_sec,
        total_mem - free_mem,
        total_mem,
        cpu_count,
        load1,
        None,
        bot_uptime_sec,
    )
}

// ------------------------------------------------------------ tanggal WIB

const HARI_ID: [&str; 7] = [
    "Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu",
];
const BULAN_ID: [&str; 12] = [
    "Januari",
    "Februari",
    "Maret",
    "April",
    "Mei",
    "Juni",
    "Juli",
    "Agustus",
    "September",
    "Oktober",
    "November",
    "Desember",
];

/// (hari, tanggal, jam) WIB, padanan `getFormattedTime` di timeHelper.js:
/// hari dan tanggal locale Indonesia, jam `HH:mm:ss`.
pub fn wib_date_parts() -> (String, String, String) {
    let now = Utc::now().with_timezone(&Jakarta);
    let hari = HARI_ID[now.weekday().num_days_from_sunday() as usize].to_string();
    let tanggal = format!(
        "{:02} {} {}",
        now.day(),
        BULAN_ID[(now.month() - 1) as usize],
        now.year()
    );
    let jam = format!("{:02}:{:02}:{:02}", now.hour(), now.minute(), now.second());
    (hari, tanggal, jam)
}

// ------------------------------------------------------------ pesan menu

/// Satu pesan menu utuh seperti yang dibangun menu.js: judul tombol,
/// teks sapaan, footer, tombol, gambar header, dan teks fallback darurat
/// kalau tombol interaktif gagal terkirim. Audio tema (assets/yapping.*)
/// tidak ikut di sini, itu pengiriman media terpisah di JS.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MenuMessage {
    pub title: String,
    pub text: String,
    pub footer: String,
    pub buttons: Vec<InfoButton>,
    /// Path gambar header relatif ke root repo, sama seperti di menu.js.
    pub image_path: String,
    pub fallback_text: String,
}

pub fn menu_message(bot_uptime_sec: f64, is_owner: bool) -> MenuMessage {
    let greeting = vps_status(bot_uptime_sec);
    let (hari, tanggal, jam) = wib_date_parts();
    menu_message_with(bot_uptime_sec, is_owner, &greeting, &hari, &tanggal, &jam)
}

/// Sama seperti `menu_message`, tapi sapaan dan tanggal diteruskan dari
/// pemanggil supaya teksnya bisa dites kata per kata.
pub fn menu_message_with(
    bot_uptime_sec: f64,
    is_owner: bool,
    greeting: &str,
    hari: &str,
    tanggal: &str,
    jam: &str,
) -> MenuMessage {
    let text = format!(
        "{greeting}\n\n📅 {hari}, {tanggal} • {jam} WIB\n\nPilih menu cepat di bawah ini kak: ✨"
    );
    MenuMessage {
        title: "QUICK BUTTONS".to_string(),
        text,
        footer: FOOTER.to_string(),
        buttons: menu_buttons(is_owner),
        image_path: "assets/claryn.jpg".to_string(),
        fallback_text: menu_fallback_text(bot_uptime_sec, greeting, hari, tanggal, jam),
    }
}

/// Teks fallback darurat menu, sama persis dengan `fallbackText` di
/// menu.js sebelum dilewatkan ke formatWhatsAppText. Formatter itu
/// (src/utils/waFormat.js) tidak diporting di sini; untuk teks statis ini
/// efeknya nyaris identitas, kecuali baris panel VPS berawalan ├ dan └
/// yang oleh formatter dibungkus pagar kode. Di sini teksnya dikirim apa
/// adanya seperti yang ditulis menu.js.
pub fn menu_fallback_text(
    bot_uptime_sec: f64,
    greeting: &str,
    hari: &str,
    tanggal: &str,
    jam: &str,
) -> String {
    let uptime = format_uptime(bot_uptime_sec);
    let p = PREFIX;
    format!(
        "*MENU*\n{greeting}\n📅 {hari}, {tanggal} • {jam} WIB\n⏳ Aktif: {uptime}\n\nPerintah utama:\n• {p}jadwal sekarang — kuliah aktif jam ini\n• {p}notif — status auto-notif kuliah\n• {p}jadwal — jadwal lengkap kelas\n• {p}rps — RPS semester 3 (AP3, Inforkes, Legal, OSK, Strukdat, Sains Data, Matin 3, Matlan 1, Statistika 1, Big Data)\n• {p}tempmail — email sementara\n• {p}claryn <tanya> — tanya Claryn AI\n• {p}uno — main UNO lawan AI\n• {p}gelas — tebak gelas, cari 1 kunci\n• {p}stiker — foto/video jadi stiker WA\n• {p}togif — video/stiker animasi jadi GIF\n• {p}jernih — jernihkan video jadi HD 720p\n• {p}smooth — jernih + gerakan halus 60fps\n• {p}gambar <deskripsi> — buat foto via Gemini ⚡ (balas foto = edit)\n• {p}edit <instruksi> — balas foto untuk diedit (~1-2 menit)\n• {p}vn <pertanyaan> — tanya Claryn, dijawab pakai voice note (~30 detik)\n• {p}kasino — lobi kasino (slot, roulette, dadu)\n• {p}play2 <judul lagu> — putar lagu + lirik karaoke\n• {p}rch <link channel> <emoji> — reaction VIP channel WA\n• {p}ping — cek kecepatan bot\n• {p}owner — kontak owner\n\nKetik {p}menu kapan pun butuh bantuan! ✨"
    )
}

// ------------------------------------------------------------------ owner

/// Kontak owner. Di JS nilainya dari config (ownerName, ownerNumber,
/// ownerLid); di sini dibaca dari env supaya tidak ada nomor yang
/// tertanam di kode: BOTWA_OWNER_JID (wajib), BOTWA_OWNER_NAME (wajib),
/// BOTWA_OWNER_LID (opsional).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OwnerContact {
    pub name: String,
    /// Nomor internasional tanpa tanda +, turunan dari JID.
    pub number: String,
    pub lid: Option<String>,
}

pub fn owner_contact_from_env() -> Option<OwnerContact> {
    let jid = std::env::var("BOTWA_OWNER_JID").ok()?;
    let name = std::env::var("BOTWA_OWNER_NAME").ok()?;
    let number: String = jid
        .split('@')
        .next()
        .unwrap_or("")
        .chars()
        .filter(|c| c.is_ascii_digit())
        .collect();
    if number.is_empty() || name.trim().is_empty() {
        return None;
    }
    let lid = std::env::var("BOTWA_OWNER_LID")
        .ok()
        .filter(|s| !s.trim().is_empty());
    Some(OwnerContact { name, number, lid })
}

/// Kartu kontak vCard persis seperti yang dibangun owner.js. Pengiriman
/// kartu kontaknya sendiri urusan lapisan integrasi.
pub fn owner_vcard(contact: &OwnerContact) -> String {
    format!(
        "BEGIN:VCARD\nVERSION:3.0\nFN:{}\nORG:Claryn AI Team;\nTEL;type=CELL;type=VOICE;waid={}:+{}\nEND:VCARD",
        contact.name, contact.number, contact.number
    )
}

/// `.owner` — teks balasan persis seperti owner.js.
pub fn owner_reply(contact: &OwnerContact) -> String {
    let lid = contact.lid.as_deref().unwrap_or("-");
    format!(
        "╔════════════════════════════════════╗\n   ✧ ✦  Ｏ Ｗ Ｎ Ｅ Ｒ  Ｉ Ｎ Ｆ Ｏ  ✦ ✧\n   « Official Creator & Developer »\n╚════════════════════════════════════╝\n\n╭─「 👑 ＫＯＮＴＡＫ  ＲＥＳＭＩ 」\n│ ⭔ 👤 *Nama:* {}\n│ ⭔ 📱 *Nomor:* +{}\n│ ⭔ 🆔 *Owner LID:* {lid}\n│ ⭔ 🤖 *Role:* Sovereign Creator of Claryn\n╰───────────────────────────\n\nSilakan hubungi kontak resmi di atas untuk keperluan administrasi, perizinan, atau penambahan fitur bot. ✨\n\n{FOOTER}",
        contact.name, contact.number
    )
}

/// Tombol di bawah teks owner, sama persis dengan `ownerButtons` di
/// owner.js.
pub fn owner_buttons(contact: &OwnerContact) -> Vec<InfoButton> {
    vec![
        InfoButton::CtaUrl {
            display_text: "💬 Chat WA Owner".to_string(),
            url: format!("https://wa.me/{}", contact.number),
        },
        InfoButton::QuickReply {
            display_text: "⏱️ Jadwal Kuliah".to_string(),
            id: format!("{PREFIX}jadwal"),
        },
        InfoButton::QuickReply {
            display_text: "🌸 Menu Utama".to_string(),
            id: format!("{PREFIX}menu"),
        },
    ]
}

// ------------------------------------------------------------------ badge

/// State badge realtime, sama seperti default jstore di
/// src/utils/vanxone/badge.js. Persistensi JSON-nya (badge.json) tidak
/// diporting di sini; strukturnya siap diserialisasi lapisan integrasi.
#[derive(Debug, Clone, PartialEq, Eq, Default, serde::Serialize, serde::Deserialize)]
#[serde(default)]
pub struct BadgeState {
    pub enabled: bool,
    /// Stiker badge dalam base64, kosong kalau belum pernah diatur.
    pub buffer: String,
    pub is_animated: bool,
    pub updated_at_ms: i64,
}

/// Hasil satu panggilan command badge: teks balasan selalu ada, sisanya
/// memberi tahu lapisan integrasi apa yang harus dilakukan.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BadgeOutcome {
    pub reply: String,
    /// Some(true/false) kalau state enabled berubah dan harus disimpan.
    pub set_enabled: Option<bool>,
    /// True kalau pengguna membalas stiker dan integrasi harus mengunduh
    /// stiker itu lalu memanggil `badge_saved_reply` atau
    /// `badge_save_error_reply`.
    pub needs_sticker_download: bool,
}

impl BadgeOutcome {
    fn reply_only(reply: String) -> Self {
        Self {
            reply,
            set_enabled: None,
            needs_sticker_download: false,
        }
    }
}

/// `.badge` dan `.badgerealtime` — logika badge.js tanpa unduhan media.
/// `quoted_is_sticker` menandakan pesan yang dibalas berisi stiker,
/// padanan pemeriksaan `quotedMsg.stickerMessage` di JS.
pub fn badge_outcome(
    is_owner: bool,
    used: &str,
    args: &[String],
    state: &BadgeState,
    quoted_is_sticker: bool,
) -> BadgeOutcome {
    if !is_owner {
        return BadgeOutcome::reply_only("⛔ Fitur ini khusus owner.".to_string());
    }

    if used.eq_ignore_ascii_case("badgerealtime") {
        let arg = args
            .first()
            .map(|a| a.to_ascii_lowercase())
            .unwrap_or_default();
        if arg != "on" && arg != "off" {
            return BadgeOutcome::reply_only(format!(
                "Status Badge Realtime: *{}*\n\nGunakan:\n• *{PREFIX}badgerealtime on*\n• *{PREFIX}badgerealtime off*",
                if state.enabled { "ON" } else { "OFF" }
            ));
        }
        let next = arg == "on";
        if state.enabled == next {
            return BadgeOutcome::reply_only(format!(
                "✗ Badge Realtime sudah {} sebelumnya.",
                if next { "aktif" } else { "nonaktif" }
            ));
        }
        if next && state.buffer.is_empty() {
            return BadgeOutcome::reply_only(format!(
                "✗ Belum ada stiker badge. Reply sebuah stiker dengan *{PREFIX}badge* dulu."
            ));
        }
        return BadgeOutcome {
            reply: format!(
                "✓ Badge Realtime berhasil {}.",
                if next { "diaktifkan" } else { "dinonaktifkan" }
            ),
            set_enabled: Some(next),
            needs_sticker_download: false,
        };
    }

    if !quoted_is_sticker {
        return BadgeOutcome::reply_only(format!(
            "❌ Reply sebuah stiker untuk mengganti badge.\n\nAktifkan reaction otomatis dengan *{PREFIX}badgerealtime on*."
        ));
    }
    BadgeOutcome {
        // Teks akhir ditentukan hasil unduhan, lihat badge_saved_reply.
        reply: String::new(),
        set_enabled: None,
        needs_sticker_download: true,
    }
}

/// Balasan setelah stiker badge berhasil diunduh dan disimpan, persis
/// seperti badge.js. Reaction ⏱️/✅/❌ di JS adalah pengiriman terpisah.
pub fn badge_saved_reply(is_animated: bool, size_bytes: usize) -> String {
    format!(
        "✅ *Badge berhasil diganti!*\n\n*Tipe:* {}\n*Ukuran:* {:.1} KB\n\nGunakan *{PREFIX}badgerealtime on/off* untuk mengatur reaction otomatis.",
        if is_animated { "Animasi 🎞️" } else { "Statis 🖼️" },
        size_bytes as f64 / 1024.0
    )
}

/// Balasan kalau unduhan atau penyimpanan stiker badge gagal.
pub fn badge_save_error_reply(error: &str) -> String {
    format!("❌ Gagal menyimpan badge: {error}")
}

// ------------------------------------------------------------------- link

/// Data link.js. Di JS dibaca dari src/database/linksData.json, berkas
/// yang tidak ada di repo (src/database/*.json di-gitignore, hanya ada
/// di VPS), jadi datanya diteruskan dari pemanggil dan tidak ada URL
/// yang dikarang di sini.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct LinkGroup {
    pub name: String,
    pub desc: String,
    pub url: String,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct LinkWebsite {
    pub name: String,
    pub desc: String,
    pub url: String,
    /// Alias pencarian. Di JS `w.alias.includes(query)`: kalau alias
    /// berupa array, yang cocok adalah elemen yang sama persis.
    #[serde(default)]
    pub alias: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct LinksData {
    pub grup: LinkGroup,
    pub websites: Vec<LinkWebsite>,
}

/// Satu pesan link utuh: judul tombol, teks, dan tombolnya, seperti yang
/// dibangun link.js sebelum dikirim sebagai tombol interaktif atau teks.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LinkMessage {
    pub title: String,
    pub text: String,
    pub buttons: Vec<InfoButton>,
}

fn menu_button() -> InfoButton {
    InfoButton::QuickReply {
        display_text: "🌸 Menu Utama".to_string(),
        id: format!("{PREFIX}menu"),
    }
}

/// `.link` — tiga jalur link.js: grup, satu website hasil filter, dan
/// daftar lengkap. Query yang tidak ketemu jatuh ke daftar lengkap,
/// sama seperti JS.
pub fn link_message(data: &LinksData, query: Option<&str>) -> LinkMessage {
    let query = query.map(|q| q.to_ascii_lowercase());

    if let Some(q) = &query {
        if q == "grup" || q == "group" || q == "wa" {
            let text = format!(
                "╔════════════════════════════════════╗\n   ✧ ✦  Ｇ Ｒ Ｕ Ｐ  Ｗ Ｈ Ａ Ｔ Ｓ Ａ Ｐ Ｐ  ✦ ✧\n   « Tautan Undangan Resmi UG »\n╚════════════════════════════════════╝\n\n╭─「 👥 ＩＮＦＯ  ＧＲＵＰ 」\n│ 🏷️ *Nama:* {}\n│ ℹ️ {}\n╰───────────────────────────\n\n🔗 *Tautan Undangan:*\n{}\n\nSilakan bergabung untuk update informasi materi dan perkuliahan terbaru! ✨\n{FOOTER}",
                data.grup.name, data.grup.desc, data.grup.url
            );
            return LinkMessage {
                title: "👥 GRUP WHATSAPP UG".to_string(),
                text,
                buttons: vec![
                    InfoButton::CtaUrl {
                        display_text: "👥 Buka / Masuk Grup WA".to_string(),
                        url: data.grup.url.clone(),
                    },
                    menu_button(),
                ],
            };
        }

        let matched = data.websites.iter().find(|w| {
            w.name.to_ascii_lowercase().contains(q.as_str()) || w.alias.iter().any(|a| a == q)
        });
        if let Some(site) = matched {
            let upper = site.name.to_uppercase();
            let text = format!(
                "╔════════════════════════════════════╗\n   ✧ ✦  Ｐ Ｏ Ｒ Ｔ Ａ Ｌ  Ｕ Ｇ  ✦ ✧\n   « Akses Link Spesifik »\n╚════════════════════════════════════╝\n\n╭─「 🌐 *{upper}* 」\n│ ℹ️ {}\n│ 🔗 *Tautan:* {}\n╰───────────────────────────\n\n{FOOTER}",
                site.desc, site.url
            );
            return LinkMessage {
                title: format!("🌐 PORTAL {upper}"),
                text,
                buttons: vec![
                    InfoButton::CtaUrl {
                        display_text: format!("🌐 Buka {}", site.name),
                        url: site.url.clone(),
                    },
                    InfoButton::QuickReply {
                        display_text: "🌐 Semua Link UG".to_string(),
                        id: format!("{PREFIX}link"),
                    },
                    menu_button(),
                ],
            };
        }
    }

    // Daftar lengkap: labelnya tetap sepuluh seperti link.js, URL diambil
    // dari websites[0..10] menurut urutan. Indeks yang tidak ada tampil
    // kosong; di JS keadaan itu melempar error dan command gagal.
    let url = |i: usize| data.websites.get(i).map(|w| w.url.as_str()).unwrap_or("");
    let text = format!(
        "╔════════════════════════════════════╗\n   ✧ ✦  Ｐ Ｏ Ｒ Ｔ Ａ Ｌ  Ｈ Ｕ Ｂ  ✦ ✧\n   « Kumpulan Link Resmi Gunadarma »\n╚════════════════════════════════════╝\n\n╭─「 👥 ＧＲＵＰ  ＷＨＡＴＳＡＰＰ 」\n│ ⭔ *Link Grup Materi:*\n│   {}\n╰───────────────────────────\n\n╭─「 🏛️ ＡＫＡＤＥＭＩＫ & ＫＡＭＰＵＳ 」\n│ ⭔ *Web Utama Gunadarma:*\n│   {}\n│ ⭔ *BAAK (Akademik & Jadwal):*\n│   {}\n│ ⭔ *Studentsite (Loket Online & Nilai):*\n│   {}\n│ ⭔ *V-Class (Perkuliahan Daring):*\n│   {}\n│ ⭔ *PSMA Online (Sertifikat & Dokumen):*\n│   {}\n│ ⭔ *Perpustakaan (E-Library UG):*\n│   {}\n│ ⭔ *UAS Online:*\n│   {}\n│ ⭔ *Ujian Mandiri (UM / SP):*\n│   {}\n│ ⭔ *Kemahasiswaan & Beasiswa:*\n│   {}\n│ ⭔ *Sistem DGX A-100 (Big Data):*\n│   {}\n╰───────────────────────────\n\n💡 *Tips:* Ketik *{PREFIX}link <nama>* untuk akses cepat (contoh: *{PREFIX}link vclass*, *{PREFIX}link grup*).\n\n{FOOTER}",
        data.grup.url,
        url(0),
        url(1),
        url(2),
        url(3),
        url(4),
        url(5),
        url(6),
        url(7),
        url(8),
        url(9),
    );
    LinkMessage {
        title: "🌐 KUMPULAN LINK PORTAL UG".to_string(),
        text,
        buttons: vec![
            InfoButton::CtaUrl {
                display_text: "🏛️ Portal BAAK UG".to_string(),
                url: "https://baak.gunadarma.ac.id".to_string(),
            },
            InfoButton::CtaUrl {
                display_text: "📖 V-Class Gunadarma".to_string(),
                url: "https://v-class.gunadarma.ac.id".to_string(),
            },
            InfoButton::CtaUrl {
                display_text: "👥 Grup WhatsApp".to_string(),
                url: data.grup.url.clone(),
            },
            menu_button(),
        ],
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_info_command_knows_aliases() {
        assert_eq!(parse_info_command(".menu").unwrap().name, "menu");
        assert_eq!(parse_info_command(".").unwrap().name, "menu");
        assert_eq!(parse_info_command(".help").unwrap().name, "menu");
        assert_eq!(parse_info_command(".allmenu").unwrap().name, "menu");
        assert_eq!(parse_info_command(".pemilik").unwrap().name, "owner");
        assert_eq!(parse_info_command(".creator").unwrap().name, "owner");
        assert_eq!(parse_info_command(".grupwa").unwrap().name, "link");
        assert_eq!(parse_info_command(".uglink").unwrap().name, "link");
        let badge = parse_info_command(".badgerealtime on").unwrap();
        assert_eq!(badge.name, "badge");
        assert_eq!(badge.used, "badgerealtime");
        assert_eq!(badge.args, vec!["on".to_string()]);
        assert_eq!(parse_info_command("menu"), None);
        assert_eq!(parse_info_command(".ping"), None);
    }

    #[test]
    fn menu_sections_match_js_counts() {
        let sections = menu_sections(false);
        assert_eq!(sections.len(), 9);
        assert_eq!(sections.iter().map(|s| s.rows.len()).sum::<usize>(), 40);
        assert_eq!(sections[0].title, "📚 Jadwal & Perkuliahan");
        assert_eq!(sections[0].rows[0].id, ".jadwal sekarang");
        assert!(sections.iter().all(|s| !s.title.contains("DHOX")));

        let owner_sections = menu_sections(true);
        assert_eq!(owner_sections.len(), 10);
        assert_eq!(
            owner_sections.iter().map(|s| s.rows.len()).sum::<usize>(),
            42
        );
        assert_eq!(owner_sections[9].title, "👻 DHOX — Owner Only");
    }

    #[test]
    fn menu_buttons_owner_gets_dhox_button() {
        let buttons = menu_buttons(false);
        assert_eq!(buttons.len(), 5);
        match &buttons[0] {
            InfoButton::SingleSelect { title, sections } => {
                assert_eq!(title, "📋 MENU LENGKAP");
                assert_eq!(sections.len(), 9);
            }
            other => panic!("expected single select, got {other:?}"),
        }
        let owner_buttons = menu_buttons(true);
        assert_eq!(owner_buttons.len(), 6);
        match &owner_buttons[1] {
            InfoButton::QuickReply { display_text, id } => {
                assert_eq!(display_text, "👻 DHOX Mode");
                assert_eq!(id, ".dhox");
            }
            other => panic!("expected quick reply, got {other:?}"),
        }
    }

    #[test]
    fn vps_status_text_matches_js_layout() {
        let text = vps_status_text(
            "vps-uji",
            90_061.0,
            2.5 * 1024.0 * 1024.0 * 1024.0,
            8.0 * 1024.0 * 1024.0 * 1024.0,
            4,
            0.42,
            Some((
                10.0 * 1024.0 * 1024.0 * 1024.0,
                40.0 * 1024.0 * 1024.0 * 1024.0,
            )),
            125.0,
        );
        assert_eq!(
            text,
            "🖥️ *VPS STATUS*\n├ Host: vps-uji\n├ Uptime: 1d 1j 1m 1s\n├ RAM: 2.5/8.0 GB (31%)\n├ CPU: 4 core • Load 0.42\n├ Disk: 10.0/40.0 GB (25%)\n└ Bot aktif: 2m 5s"
        );
        // Tanpa disk, barisnya dilewati seperti try/catch statfs di JS.
        let no_disk = vps_status_text("h", 0.0, 0.0, 1.0, 1, 0.0, None, 0.0);
        assert!(!no_disk.contains("Disk"));
    }

    #[test]
    fn menu_message_and_fallback_keep_js_text() {
        let msg = menu_message_with(
            125.0,
            false,
            "SAPAAN",
            "Senin",
            "14 Desember 2026",
            "01:44:00",
        );
        assert_eq!(msg.title, "QUICK BUTTONS");
        assert_eq!(
            msg.text,
            "SAPAAN\n\n📅 Senin, 14 Desember 2026 • 01:44:00 WIB\n\nPilih menu cepat di bawah ini kak: ✨"
        );
        assert_eq!(msg.footer, FOOTER);
        assert_eq!(msg.image_path, "assets/claryn.jpg");
        assert!(msg.fallback_text.starts_with("*MENU*\nSAPAAN\n"));
        assert!(msg.fallback_text.contains("⏳ Aktif: 2m 5s"));
        assert!(msg
            .fallback_text
            .contains("• .jadwal sekarang — kuliah aktif jam ini"));
        assert!(msg.fallback_text.contains("• .owner — kontak owner"));
        assert!(msg
            .fallback_text
            .ends_with("Ketik .menu kapan pun butuh bantuan! ✨"));
    }

    fn fake_owner() -> OwnerContact {
        OwnerContact {
            name: "Owner Uji".to_string(),
            number: "620000000000".to_string(),
            lid: None,
        }
    }

    #[test]
    fn owner_reply_vcard_and_buttons_match_js() {
        let contact = fake_owner();
        let text = owner_reply(&contact);
        assert!(text.contains("│ ⭔ 👤 *Nama:* Owner Uji"));
        assert!(text.contains("│ ⭔ 📱 *Nomor:* +620000000000"));
        assert!(text.contains("│ ⭔ 🆔 *Owner LID:* -"));
        assert!(text.ends_with(FOOTER));
        assert_eq!(
            owner_vcard(&contact),
            "BEGIN:VCARD\nVERSION:3.0\nFN:Owner Uji\nORG:Claryn AI Team;\nTEL;type=CELL;type=VOICE;waid=620000000000:+620000000000\nEND:VCARD"
        );
        let buttons = owner_buttons(&contact);
        assert_eq!(buttons.len(), 3);
        match &buttons[0] {
            InfoButton::CtaUrl { display_text, url } => {
                assert_eq!(display_text, "💬 Chat WA Owner");
                assert_eq!(url, "https://wa.me/620000000000");
            }
            other => panic!("expected cta url, got {other:?}"),
        }
    }

    #[test]
    fn badge_outcome_covers_all_js_branches() {
        let empty = BadgeState::default();
        // Bukan owner.
        let out = badge_outcome(false, "badge", &[], &empty, true);
        assert_eq!(out.reply, "⛔ Fitur ini khusus owner.");
        // Status tanpa argumen.
        let out = badge_outcome(true, "badgerealtime", &[], &empty, false);
        assert!(out.reply.starts_with("Status Badge Realtime: *OFF*"));
        assert_eq!(out.set_enabled, None);
        // Nyalakan tapi belum ada stiker.
        let out = badge_outcome(true, "badgerealtime", &["on".to_string()], &empty, false);
        assert_eq!(
            out.reply,
            "✗ Belum ada stiker badge. Reply sebuah stiker dengan *.badge* dulu."
        );
        // Sudah dalam keadaan yang diminta.
        let out = badge_outcome(true, "badgerealtime", &["off".to_string()], &empty, false);
        assert_eq!(out.reply, "✗ Badge Realtime sudah nonaktif sebelumnya.");
        // Nyalakan dengan stiker tersedia.
        let with_sticker = BadgeState {
            buffer: "aGVsbG8=".to_string(),
            ..BadgeState::default()
        };
        let out = badge_outcome(
            true,
            "badgerealtime",
            &["on".to_string()],
            &with_sticker,
            false,
        );
        assert_eq!(out.reply, "✓ Badge Realtime berhasil diaktifkan.");
        assert_eq!(out.set_enabled, Some(true));
        // Matikan yang sedang nyala.
        let enabled = BadgeState {
            enabled: true,
            ..with_sticker.clone()
        };
        let out = badge_outcome(true, "badgerealtime", &["off".to_string()], &enabled, false);
        assert_eq!(out.reply, "✓ Badge Realtime berhasil dinonaktifkan.");
        assert_eq!(out.set_enabled, Some(false));
        // .badge tanpa membalas stiker.
        let out = badge_outcome(true, "badge", &[], &empty, false);
        assert!(out
            .reply
            .starts_with("❌ Reply sebuah stiker untuk mengganti badge."));
        assert!(!out.needs_sticker_download);
        // .badge membalas stiker: integrasi yang mengunduh.
        let out = badge_outcome(true, "badge", &[], &empty, true);
        assert!(out.needs_sticker_download);
        // Teks hasil simpan dan gagal simpan.
        assert!(badge_saved_reply(true, 2048).contains("*Tipe:* Animasi 🎞️"));
        assert!(badge_saved_reply(false, 1536).contains("*Ukuran:* 1.5 KB"));
        assert_eq!(
            badge_save_error_reply("Gagal mengunduh file stiker."),
            "❌ Gagal menyimpan badge: Gagal mengunduh file stiker."
        );
    }

    fn fake_links() -> LinksData {
        LinksData {
            grup: LinkGroup {
                name: "Grup Uji".to_string(),
                desc: "Deskripsi grup uji".to_string(),
                url: "https://chat.whatsapp.com/uji".to_string(),
            },
            websites: (0..10)
                .map(|i| LinkWebsite {
                    name: format!("Situs {i}"),
                    desc: format!("Deskripsi {i}"),
                    url: format!("https://situs{i}.example.ac.id"),
                    alias: vec![format!("alias{i}")],
                })
                .collect(),
        }
    }

    #[test]
    fn link_message_grup_branch() {
        let msg = link_message(&fake_links(), Some("grup"));
        assert_eq!(msg.title, "👥 GRUP WHATSAPP UG");
        assert!(msg.text.contains("│ 🏷️ *Nama:* Grup Uji"));
        assert!(msg.text.contains("https://chat.whatsapp.com/uji"));
        assert_eq!(msg.buttons.len(), 2);
    }

    #[test]
    fn link_message_single_site_by_name_and_alias() {
        let by_name = link_message(&fake_links(), Some("situs 3"));
        assert_eq!(by_name.title, "🌐 PORTAL SITUS 3");
        assert!(by_name.text.contains("https://situs3.example.ac.id"));
        let by_alias = link_message(&fake_links(), Some("ALIAS4"));
        assert_eq!(by_alias.title, "🌐 PORTAL SITUS 4");
        assert_eq!(by_alias.buttons.len(), 3);
    }

    #[test]
    fn link_message_full_list_and_unmatched_fallthrough() {
        let full = link_message(&fake_links(), None);
        assert_eq!(full.title, "🌐 KUMPULAN LINK PORTAL UG");
        assert!(full
            .text
            .contains("│ ⭔ *Web Utama Gunadarma:*\n│   https://situs0.example.ac.id"));
        assert!(full
            .text
            .contains("│ ⭔ *Sistem DGX A-100 (Big Data):*\n│   https://situs9.example.ac.id"));
        assert!(full.text.contains("💡 *Tips:* Ketik *.link <nama>*"));
        assert_eq!(full.buttons.len(), 4);
        // Query tidak ketemu: jatuh ke daftar lengkap seperti JS.
        let unmatched = link_message(&fake_links(), Some("tidakada"));
        assert_eq!(unmatched.title, full.title);
    }
}
