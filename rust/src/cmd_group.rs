//! Porting command grup dan utilitas dari `src/commands/` versi JavaScript:
//! `.group` (hidetag, tagall, infogrup), `.notif`, `.password`, `.sherlock`.
//!
//! Sama seperti `commands.rs`, teks balasan disamakan kata per kata dengan
//! aslinya dan logika murni dipisah dari pengiriman supaya bisa dites tanpa
//! koneksi WhatsApp. Bagian live (ambil metadata grup, kirim dengan mention)
//! memakai API whatsapp-rust 0.8 yang terverifikasi dari dokumentasi dan
//! source-nya: `client.groups().fetch_metadata(&Jid)`, `GroupMetadata`,
//! `GroupParticipant`, `ParticipantType::{Member, Admin, SuperAdmin}`,
//! `wa::Message::text_with_context` dengan `ContextInfo.mentioned_jid`,
//! dan `client.send(SendRequest::new(chat, msg))`.
//!
//! Identitas owner tidak pernah ditulis di kode. Owner dibaca dari env
//! `BOTWA_OWNER_JID` (boleh beberapa JID dipisah koma, termasuk bentuk LID).

// Permukaan API diporting mendahului wiring live (tombol, media quote);
// dead_code di modul ini disengaja sampai jalur itu terhubung.
#![allow(dead_code)]
use crate::commands::{FOOTER, PREFIX};
use anyhow::Result;
use chrono::{DateTime, Datelike, TimeZone, Timelike, Utc};
use chrono_tz::Asia::Jakarta;
use rusqlite::{params, Connection, OptionalExtension};
use std::path::Path;
use std::sync::Mutex;
use whatsapp_rust::proto_helpers::MessageBuilderExt;
use whatsapp_rust::waproto::whatsapp as wa;
use whatsapp_rust::{Client, GroupMetadata, Jid, ParticipantType, SendRequest};

// =========================================================================
// Helper JID, porting bagian jidHelper.js yang dipakai empat command ini
// =========================================================================

/// Bersihkan JID dari suffix multi-device, sama seperti `cleanJid`:
/// `62812:2@s.whatsapp.net` menjadi `62812@s.whatsapp.net`.
pub fn clean_jid(jid: &str) -> String {
    match jid.split_once('@') {
        Some((user, server)) => {
            let user = user.split(':').next().unwrap_or(user);
            format!("{user}@{server}")
        }
        None => jid.split(':').next().unwrap_or(jid).to_string(),
    }
}

/// Angka saja dari JID, sama seperti `extractNumber`.
pub fn jid_number(jid: &str) -> String {
    let user = jid.split('@').next().unwrap_or(jid);
    let user = user.split(':').next().unwrap_or(user);
    user.chars().filter(|c| c.is_ascii_digit()).collect()
}

pub fn is_group_jid(jid: &str) -> bool {
    jid.ends_with("@g.us")
}

/// Nomor telepon jadi JID, sama seperti `phoneToJid` untuk nomor biasa
/// (08xx menjadi 628xx). Jalur reverse-mapping LID versi JS membaca file
/// sesi Baileys, di Rust pemetaan LID ke nomor ditanggung whatsapp-rust
/// (`GroupParticipant.phone_number`), jadi di sini LID dibiarkan apa adanya.
pub fn phone_to_jid(num: &str) -> String {
    let cleaned: String = num.chars().filter(|c| c.is_ascii_digit()).collect();
    if cleaned.is_empty() {
        return String::new();
    }
    let formatted = match cleaned.strip_prefix('0') {
        Some(rest) => format!("62{rest}"),
        None => cleaned,
    };
    format!("{formatted}@s.whatsapp.net")
}

/// Daftar JID owner dari env `BOTWA_OWNER_JID`, dibersihkan sekali jalan.
pub fn owner_jids() -> Vec<String> {
    std::env::var("BOTWA_OWNER_JID")
        .unwrap_or_default()
        .split(',')
        .map(|s| clean_jid(s.trim()))
        .filter(|s| !s.is_empty())
        .collect()
}

/// Predikat owner murni: pengirim cocok dengan salah satu JID owner
/// (perbandingan nomor saja supaya bentuk LID dan nomor sama-sama kena).
pub fn is_owner(sender_jid: &str, owners: &[String]) -> bool {
    let sender = clean_jid(sender_jid);
    let sender_num = jid_number(&sender);
    owners.iter().any(|owner| {
        let owner = clean_jid(owner);
        owner == sender || (!sender_num.is_empty() && jid_number(&owner) == sender_num)
    })
}

/// Gerbang broadcast hidetag/tagall dari group.js: admin grup atau owner.
pub fn can_broadcast(is_admin: bool, is_owner: bool) -> bool {
    is_admin || is_owner
}

// =========================================================================
// Waktu WIB berbahasa Indonesia, porting getFormattedTime di timeHelper.js
// =========================================================================

const HARI_ID: [&str; 7] = [
    "Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jum'at", "Sabtu",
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

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WibTime {
    pub hari: String,
    pub tanggal: String,
    pub jam: String,
}

pub fn wib_time_at(unix_seconds: i64) -> WibTime {
    let dt = Utc
        .timestamp_opt(unix_seconds, 0)
        .single()
        .unwrap_or_else(Utc::now)
        .with_timezone(&Jakarta);
    WibTime {
        hari: HARI_ID[dt.weekday().num_days_from_sunday() as usize].to_string(),
        tanggal: format!(
            "{:02} {} {}",
            dt.day(),
            BULAN_ID[(dt.month() - 1) as usize],
            dt.year()
        ),
        jam: format!("{:02}:{:02}:{:02}", dt.hour(), dt.minute(), dt.second()),
    }
}

pub fn wib_now() -> WibTime {
    wib_time_at(Utc::now().timestamp())
}

/// Format tanggal pembuatan grup, sama seperti moment
/// `DD MMMM YYYY, HH:mm [WIB]` di group.js.
pub fn format_creation_wib(unix_seconds: u64) -> String {
    let dt: DateTime<Utc> = match Utc.timestamp_opt(unix_seconds as i64, 0).single() {
        Some(dt) => dt,
        None => return "Tidak tercatat".to_string(),
    };
    let dt = dt.with_timezone(&Jakarta);
    format!(
        "{:02} {} {}, {:02}:{:02} WIB",
        dt.day(),
        BULAN_ID[(dt.month() - 1) as usize],
        dt.year(),
        dt.hour(),
        dt.minute()
    )
}

// =========================================================================
// .group — porting group.js (hidetag, tagall, infogrup)
// =========================================================================

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GroupMode {
    HideTag,
    TagAll,
    Info,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Role {
    Member,
    Admin,
    SuperAdmin,
}

impl Role {
    pub fn is_admin(self) -> bool {
        matches!(self, Role::Admin | Role::SuperAdmin)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Participant {
    pub jid: String,
    pub role: Role,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GroupInfo {
    pub id: String,
    pub subject: String,
    pub description: Option<String>,
    pub creation_unix: Option<u64>,
    pub creator_jid: Option<String>,
    pub participants: Vec<Participant>,
    pub is_bot_admin: bool,
}

impl GroupInfo {
    pub fn admins(&self) -> Vec<&Participant> {
        self.participants
            .iter()
            .filter(|p| p.role.is_admin())
            .collect()
    }

    pub fn mention_jids(&self) -> Vec<String> {
        self.participants
            .iter()
            .map(|p| clean_jid(&p.jid))
            .filter(|j| !j.is_empty())
            .collect()
    }
}

/// Tentukan mode dari command yang dipakai dan argumen pertama, sama
/// seperti `isHideTag` / `isTagAll` di group.js. Sisanya infogrup.
pub fn parse_group_mode(command_used: &str, first_arg: Option<&str>) -> GroupMode {
    let used = command_used.to_ascii_lowercase();
    let arg = first_arg.unwrap_or("").to_ascii_lowercase();
    if used == "hidetag" || used == "ht" || arg == "hidetag" || arg == "ht" {
        GroupMode::HideTag
    } else if used == "tagall" || used == "everyone" || arg == "tagall" || arg == "everyone" {
        GroupMode::TagAll
    } else {
        GroupMode::Info
    }
}

/// Pesan pengumuman: teks sesudah kata mode dibuang, sama seperti
/// `text.replace(/^(hidetag|ht)\s*/i, "")` di group.js.
pub fn announcement_text(mode: GroupMode, text: &str) -> String {
    let words: &[&str] = match mode {
        GroupMode::HideTag => &["hidetag", "ht"],
        GroupMode::TagAll => &["tagall", "everyone"],
        GroupMode::Info => &[],
    };
    let trimmed = text.trim_start();
    let lower = trimmed.to_ascii_lowercase();
    for word in words {
        if let Some(rest) = lower.strip_prefix(word) {
            // Kata mode harus berdiri sendiri, bukan awalan kata lain.
            if rest.is_empty() || rest.starts_with(char::is_whitespace) {
                return trimmed[word.len()..].trim().to_string();
            }
        }
    }
    trimmed.trim().to_string()
}

pub fn group_not_in_group_text() -> String {
    format!(
        "╔════════════════════════════════════╗\n   ✧ ✦  Ｐ Ｅ Ｒ Ｉ Ｎ Ｇ Ａ Ｔ Ａ Ｎ  ✦ ✧\n╚════════════════════════════════════╝\n\n╭─「 ⚠️ ＫＨＵＳＵＳ  ＧＲＵＰ 」\n│ Perintah ini dirancang khusus untuk\n│ interaksi di dalam Grup WhatsApp,\n│ bukan di obrolan pribadi (PC).\n╰───────────────────────────\n\n💡 _Gunakan perintah ini langsung di dalam grup kelas kamu ya!_\n\n{FOOTER}"
    )
}

pub fn group_broadcast_rejected_text(mode: GroupMode) -> String {
    let feature = match mode {
        GroupMode::HideTag => "Hidetag",
        _ => "TagAll",
    };
    format!(
        "╔════════════════════════════════════╗\n   ✧ ✦  Ａ Ｋ Ｓ Ｅ Ｓ  Ｄ Ｉ Ｔ Ｏ Ｌ Ａ Ｋ  ✦ ✧\n╚════════════════════════════════════╝\n\n╭─「 ⛔ ＫＨＵＳＵＳ  ＡＤＭＩＮ  ＧＲＵＰ 」\n│ Fitur *{feature}* hanya dapat digunakan\n│ oleh *Admin Grup* atau *Owner Bot* demi mencegah\n│ penyalahgunaan spam mention kepada seluruh anggota.\n╰───────────────────────────\n\n💡 _Jika ada pengumuman penting, silakan hubungi admin grup ya!_\n\n{FOOTER}"
    )
}

/// Balasan hidetag beserta daftar mention seluruh anggota.
pub fn hidetag_reply(
    info: &GroupInfo,
    sender_jid: &str,
    announcement: &str,
    time: &WibTime,
) -> (String, Vec<String>) {
    let pesan = if announcement.is_empty() {
        "Perhatian kepada seluruh anggota grup!"
    } else {
        announcement
    };
    let text = format!(
        "╔════════════════════════════════════╗\n   ✧ ✦  Ｂ Ｒ Ｏ Ａ Ｄ Ｃ Ａ Ｓ Ｔ  ✦ ✧\n   « Hidden Mention Seluruh Anggota »\n╚════════════════════════════════════╝\n\n╭─「 📢 ＩＮＦＯ  ＰＥＮＧＵＭＵＭＡＮ 」\n│ 🏷️ *Grup:* {}\n│ 👤 *Pengirim:* @{}\n│ 🗓️ *Hari/Tgl:* {}, {}\n│ ⏰ *Waktu:* {} WIB\n│ 👥 *Penerima:* {} Anggota\n╰───────────────────────────\n\n╭─「 📝 ＰＥＳＡＮ 」\n│ {pesan}\n╰───────────────────────────\n\n💡 _Pesan ini otomatis menotifikasi seluruh anggota grup._\n\n{FOOTER}",
        info.subject,
        jid_number(sender_jid),
        time.hari,
        time.tanggal,
        time.jam,
        info.participants.len(),
    );
    (text, info.mention_jids())
}

/// Balasan tagall beserta daftar mention seluruh anggota.
pub fn tagall_reply(
    info: &GroupInfo,
    sender_jid: &str,
    announcement: &str,
    time: &WibTime,
) -> (String, Vec<String>) {
    let pesan = if announcement.is_empty() {
        "Perhatian dan mari berkumpul semua anggota!"
    } else {
        announcement
    };
    let member_list: Vec<String> = info
        .participants
        .iter()
        .enumerate()
        .map(|(idx, p)| {
            let badge = match p.role {
                Role::SuperAdmin => " 👑 [Owner]",
                Role::Admin => " 🛡️ [Admin]",
                Role::Member => "",
            };
            format!("│ [{:02}] @{}{badge}", idx + 1, jid_number(&p.jid))
        })
        .collect();
    let text = format!(
        "╔════════════════════════════════════╗\n   ✧ ✦  Ｔ Ａ Ｇ  Ａ Ｌ Ｌ  ✦ ✧\n   « Roster Mention Semua Anggota »\n╚════════════════════════════════════╝\n\n╭─「 📢 ＩＮＦＯ  ＰＥＮＧＵＭＵＭＡＮ 」\n│ 🏷️ *Grup:* {}\n│ 👤 *Pengirim:* @{}\n│ 🗓️ *Hari/Tgl:* {}, {}\n│ ⏰ *Waktu:* {} WIB\n│ 👥 *Total:* {} Anggota\n╰───────────────────────────\n\n╭─「 💬 ＩＳＩ  ＰＥＳＡＮ 」\n│ \"{pesan}\"\n╰───────────────────────────\n\n╭─「 👥 ＤＡＦＴＡＲ  ＡＮＧＧＯＴＡ 」\n{}\n╰───────────────────────────\n\n{FOOTER}",
        info.subject,
        jid_number(sender_jid),
        time.hari,
        time.tanggal,
        time.jam,
        info.participants.len(),
        member_list.join("\n"),
    );
    (text, info.mention_jids())
}

/// Balasan infogrup beserta mention admin dan pembuat grup.
/// Tombol interaktif versi JS belum dipakai, yang dikirim jalur teks
/// yang di JS pun jadi fallback-nya (sama seperti `.ping`).
pub fn infogrup_reply(info: &GroupInfo) -> (String, Vec<String>) {
    let admins = info.admins();
    let desc_lines = match info.description.as_deref().map(str::trim) {
        Some(desc) if !desc.is_empty() => desc
            .lines()
            .map(|l| format!("│ {l}"))
            .collect::<Vec<_>>()
            .join("\n"),
        _ => "│ _Tidak ada deskripsi grup yang disetel._".to_string(),
    };
    let creation = info
        .creation_unix
        .map(format_creation_wib)
        .unwrap_or_else(|| "Tidak tercatat".to_string());
    let creator_num = info
        .creator_jid
        .as_deref()
        .map(jid_number)
        .filter(|n| !n.is_empty())
        .unwrap_or_else(|| "Admin Sistem".to_string());
    let admin_list: Vec<String> = admins
        .iter()
        .enumerate()
        .map(|(i, a)| {
            let tag = if a.role == Role::SuperAdmin {
                "Founder / Superadmin 👑"
            } else {
                "Admin Grup 🛡️"
            };
            format!("│ [{:02}] @{} › _{tag}_", i + 1, jid_number(&a.jid))
        })
        .collect();
    let bot_status = if info.is_bot_admin {
        "Admin Grup 🛡️"
    } else {
        "Anggota Biasa"
    };
    let text = format!(
        "╔════════════════════════════════════╗\n   ✧ ✦  Ｉ Ｎ Ｆ Ｏ  Ｇ Ｒ Ｕ Ｐ  ✦ ✧\n   « WhatsApp Group Dashboard »\n╚════════════════════════════════════╝\n\n╭─「 🏛️ ＲＩＮＣＩＡＮ  ＧＲＵＰ 」\n│ 🏷️ *Nama Grup:* {}\n│ 🆔 *ID Grup:* {}\n│ 📅 *Dibuat:* {creation}\n│ 👑 *Pembuat:* @{creator_num}\n│ 👥 *Total Anggota:* {} Orang\n│ 🛡️ *Jumlah Admin:* {} Orang\n│ 🤖 *Status Claryn:* {bot_status}\n╰───────────────────────────\n\n╭─「 📝 ＤＥＳＫＲＩＰＳＩ  ＧＲＵＰ 」\n{desc_lines}\n╰───────────────────────────\n\n╭─「 👑 ＤＡＦＴＡＲ  ＡＤＭＩＮ 」\n{}\n╰───────────────────────────\n\n╭─「 ⚡ ＭＥＮＵ  ＰＩＮＴＡＳＡＮ 」\n│ ⭔ *{PREFIX}tagall <pesan>* › _Mention anggota dengan list_\n│ ⭔ *{PREFIX}hidetag <pesan>* › _Broadcast tag tersembunyi_\n│ ⭔ *{PREFIX}jadwal sekarang* › _Kuliah aktif jam ini_\n│ ⭔ *{PREFIX}link* › _Portal akademik & grup materi_\n╰───────────────────────────\n\n{FOOTER}",
        info.subject,
        info.id,
        info.participants.len(),
        admins.len(),
        admin_list.join("\n"),
    );
    let mut mentions: Vec<String> = admins.iter().map(|a| clean_jid(&a.jid)).collect();
    if let Some(creator) = &info.creator_jid {
        mentions.push(clean_jid(creator));
    }
    (text, mentions)
}

/// Konversi metadata whatsapp-rust ke bentuk murni di atas.
/// Field yang dipakai terverifikasi dari source v0.8.0
/// (`src/features/groups.rs`): `id`, `subject`, `participants`
/// (`jid`, `participant_type`), `creator`, `creation_time`, `description`.
pub fn group_info_from_metadata(metadata: &GroupMetadata, bot_jid: &str) -> GroupInfo {
    let bot = clean_jid(bot_jid);
    let participants: Vec<Participant> = metadata
        .participants
        .iter()
        .map(|p| Participant {
            jid: p.jid.to_string(),
            role: match p.participant_type {
                ParticipantType::SuperAdmin => Role::SuperAdmin,
                ParticipantType::Admin => Role::Admin,
                ParticipantType::Member => Role::Member,
            },
        })
        .collect();
    let is_bot_admin = participants
        .iter()
        .any(|p| clean_jid(&p.jid) == bot && p.role.is_admin());
    GroupInfo {
        id: metadata.id.to_string(),
        subject: metadata.subject.clone().unwrap_or_default(),
        description: metadata.description.clone(),
        creation_unix: metadata.creation_time,
        creator_jid: metadata.creator.as_ref().map(|j| j.to_string()),
        participants,
        is_bot_admin,
    }
}

/// Ambil metadata grup live, padanan `sock.groupMetadata(from)` di group.js.
/// Catatan integrasi: nama entry point `fetch_metadata` terverifikasi dari
/// dokumentasi Groups whatsapp-rust 0.8, tipe kembaliannya diasumsikan
/// `GroupMetadata` sesuai tabel proyeksi di halaman yang sama.
pub async fn fetch_group_info(
    client: &Client,
    chat: &Jid,
    bot_jid: &str,
) -> std::result::Result<GroupInfo, Box<dyn std::error::Error>> {
    let metadata = client.groups().fetch_metadata(chat).await?;
    Ok(group_info_from_metadata(&metadata, bot_jid))
}

/// Kirim teks dengan mention, padanan
/// `sock.sendMessage(from, { text, mentions })` di Baileys.
pub async fn send_group_reply(
    client: &Client,
    chat: &Jid,
    text: String,
    mentions: &[String],
) -> std::result::Result<(), Box<dyn std::error::Error>> {
    let message = if mentions.is_empty() {
        wa::Message::text(text)
    } else {
        let mut context = wa::ContextInfo::default();
        context.mentioned_jid = mentions.iter().map(|m| m.as_str().into()).collect();
        wa::Message::text_with_context(text, context)
    };
    client.send(SendRequest::new(chat, message)).await?;
    Ok(())
}

// =========================================================================
// .notif — porting notif.js + notifManager.js
// =========================================================================

pub const VALID_CLASSES: [&str; 4] = ["2IA13", "2IA14", "2IA15", "ALL"];

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum NotifAction {
    /// Tanpa argumen atau argumen tidak dikenal: tampilkan status.
    Status,
    /// `.notif kelas 2ia13`, `.notif set 2ia13`, atau `.notif 2ia13` (owner).
    SetClass(String),
    /// `.notif off` matikan saklar master (owner).
    Off,
    /// `.notif mute` bisukan grup ini (siapa saja).
    Mute,
    /// `.notif on` nyalakan lagi.
    On,
}

/// Parsing argumen sama seperti notif.js: argumen pertama jadi action,
/// argumen kedua jadi kelas target.
pub fn parse_notif_action(args: &[&str]) -> NotifAction {
    let action = args.first().map(|a| a.to_ascii_lowercase());
    let target_class = args.get(1).map(|a| a.to_ascii_uppercase());
    match action.as_deref() {
        Some("kelas") | Some("set") => NotifAction::SetClass(target_class.unwrap_or_default()),
        Some(a) if VALID_CLASSES.contains(&a.to_ascii_uppercase().as_str()) => {
            NotifAction::SetClass(target_class.unwrap_or_else(|| a.to_ascii_uppercase()))
        }
        Some("off") => NotifAction::Off,
        Some("mute") => NotifAction::Mute,
        Some("on") => NotifAction::On,
        _ => NotifAction::Status,
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NotifTarget {
    pub jid: String,
    pub class_name: String,
    pub enabled: bool,
    pub is_group: bool,
    pub name: String,
}

/// Penyimpanan pengaturan auto-notif, semantik sama dengan notifManager.js
/// tapi SQLite, bukan file JSON. Saklar master default nyala.
pub struct NotifStore {
    conn: Mutex<Connection>,
}

impl NotifStore {
    pub fn open(path: &Path) -> Result<Self> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let conn = Connection::open(path)?;
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS notif_settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS notif_targets (
                jid TEXT PRIMARY KEY,
                class_name TEXT NOT NULL,
                enabled INTEGER NOT NULL DEFAULT 1,
                is_group INTEGER NOT NULL DEFAULT 0,
                name TEXT NOT NULL DEFAULT 'Chat'
            );",
        )?;
        Ok(Self {
            conn: Mutex::new(conn),
        })
    }

    /// Sama seperti `isGlobalEnabled`: hanya false kalau pernah dimatikan.
    pub fn is_global_enabled(&self) -> Result<bool> {
        let conn = self.conn.lock().expect("notif mutex poisoned");
        let value: Option<String> = conn
            .query_row(
                "SELECT value FROM notif_settings WHERE key = 'globalEnabled'",
                [],
                |row| row.get(0),
            )
            .optional()?;
        Ok(value.as_deref() != Some("false"))
    }

    pub fn set_global_enabled(&self, enabled: bool) -> Result<()> {
        let conn = self.conn.lock().expect("notif mutex poisoned");
        conn.execute(
            "INSERT INTO notif_settings (key, value) VALUES ('globalEnabled', ?1)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![if enabled { "true" } else { "false" }],
        )?;
        Ok(())
    }

    pub fn get_target(&self, jid: &str) -> Result<Option<NotifTarget>> {
        let conn = self.conn.lock().expect("notif mutex poisoned");
        let target = conn
            .query_row(
                "SELECT jid, class_name, enabled, is_group, name
                 FROM notif_targets WHERE jid = ?1",
                params![jid],
                |row| {
                    Ok(NotifTarget {
                        jid: row.get(0)?,
                        class_name: row.get(1)?,
                        enabled: row.get::<_, i64>(2)? != 0,
                        is_group: row.get::<_, i64>(3)? != 0,
                        name: row.get(4)?,
                    })
                },
            )
            .optional()?;
        Ok(target)
    }

    /// Sama seperti `setTargetNotif`: simpan target dalam keadaan aktif.
    pub fn set_target(
        &self,
        jid: &str,
        class_name: &str,
        name: &str,
        is_group: bool,
    ) -> Result<()> {
        let conn = self.conn.lock().expect("notif mutex poisoned");
        conn.execute(
            "INSERT INTO notif_targets (jid, class_name, enabled, is_group, name)
             VALUES (?1, ?2, 1, ?3, ?4)
             ON CONFLICT(jid) DO UPDATE SET
                class_name = excluded.class_name,
                enabled = 1,
                is_group = excluded.is_group,
                name = excluded.name",
            params![jid, class_name.to_ascii_uppercase(), is_group as i64, name],
        )?;
        Ok(())
    }

    /// Sama seperti `disableTargetNotif`: grup yang belum terdaftar tetap
    /// dibuatkan entri nonaktif supaya mute benar-benar berlaku.
    pub fn disable_target(&self, jid: &str) -> Result<()> {
        let conn = self.conn.lock().expect("notif mutex poisoned");
        conn.execute(
            "INSERT INTO notif_targets (jid, class_name, enabled, is_group, name)
             VALUES (?1, 'ALL', 0, ?2, 'Chat')
             ON CONFLICT(jid) DO UPDATE SET enabled = 0",
            params![jid, is_group_jid(jid) as i64],
        )?;
        Ok(())
    }
}

pub fn notif_need_owner_text() -> String {
    "🔒 Fitur ini khusus owner ya. Hanya Kak Musa yang bisa mengatur auto-notif.".to_string()
}

pub fn notif_pc_notice_text(global_enabled: bool) -> String {
    let status = if global_enabled {
        "Notifikasi sudah **AUTO ON** di setiap grup tempat Claryn berada! ✨"
    } else {
        "Auto-notif grup saat ini **MATI** 🔴 — hanya Kak Musa yang bisa mengaktifkannya lagi."
    };
    format!(
        "╔════════════════════════════════════╗\n   ✧ ✦  Ａ Ｕ Ｔ Ｏ  Ｎ Ｏ Ｔ Ｉ Ｆ  ✦ ✧\n╚════════════════════════════════════╝\n\n╭─「 ℹ️ ＫＨＵＳＵＳ  ＧＲＵＰ 」\n│ Sistem auto notifikasi jadwal kuliah Claryn\n│ disetel khusus untuk grup WhatsApp agar tidak\n│ memenuhi obrolan pribadi Anda.\n╰───────────────────────────\n\n{status}\n\n{FOOTER}"
    )
}

pub fn notif_invalid_class_text() -> String {
    format!(
        "⚠️ *Pilihan Kelas Valid:* 2IA13, 2IA14, 2IA15, atau ALL.\nContoh: *{PREFIX}notif kelas 2ia13*"
    )
}

pub fn notif_class_updated_text(chosen_class: &str, group_name: &str) -> String {
    format!(
        "╔════════════════════════════════════╗\n   ✧ ✦  Ａ Ｕ Ｔ Ｏ  Ｎ Ｏ Ｔ Ｉ Ｆ  ✦ ✧\n   « Konfigurasi Kelas Diperbarui »\n╚════════════════════════════════════╝\n\n╭─「 🔔 ＳＴＡＴＵＳ  ＮＯＴＩＦＩＫＡＳＩ 」\n│ 🌸 *Status:* AUTO ON (Aktif Otomatis) 🟢\n│ 🏫 *Target Kelas:* {chosen_class}\n│ 🏷️ *Grup:* {group_name}\n╰───────────────────────────\n\n╭─「 ⏱️ ３  ＣＨＥＣＫＰＯＩＮＴ 」\n│ 1. ⏰ H-30 Menit sebelum jam kuliah\n│ 2. ⏳ H-15 Menit persiapan kuliah\n│ 3. 🔔 Tepat waktu saat kuliah dimulai\n╰───────────────────────────\n\nClaryn akan otomatis mengirimkan pengingat untuk jadwal kelas **{chosen_class}** di grup ini! ✨\n\n{FOOTER}"
    )
}

pub fn notif_off_text() -> String {
    format!(
        "╔════════════════════════════════════╗\n   ✧ ✦  Ａ Ｕ Ｔ Ｏ  Ｎ Ｏ Ｔ Ｉ Ｆ  ✦ ✧\n╚════════════════════════════════════╝\n\n╭─「 🔴 ＳＴＡＴＵＳ: ＭＡＴＩ  ＧＬＯＢＡＬ 」\n│ Auto-notif dimatikan untuk SEMUA grup.\n│ Tidak ada pengingat kuliah yang dikirim\n│ sampai Kak Musa menyalakannya lagi.\n╰───────────────────────────\n\n💡 _Hanya owner yang bisa mengaktifkan lagi: *{PREFIX}notif on*._\n\n{FOOTER}"
    )
}

pub fn notif_mute_text() -> String {
    format!(
        "╔════════════════════════════════════╗\n   ✧ ✦  Ａ Ｕ Ｔ Ｏ  Ｎ Ｏ Ｔ Ｉ Ｆ  ✦ ✧\n╚════════════════════════════════════╝\n\n╭─「 🔴 ＳＴＡＴＵＳ: ＤＩＢＩＳＵＫＡＮ 」\n│ Claryn tidak akan mengirimkan pengingat\n│ jadwal kuliah otomatis di grup ini.\n╰───────────────────────────\n\n💡 _Ketik *{PREFIX}notif on* untuk mengaktifkannya kembali._\n\n{FOOTER}"
    )
}

pub fn notif_on_text() -> String {
    format!(
        "╔════════════════════════════════════╗\n   ✧ ✦  Ａ Ｕ Ｔ Ｏ  Ｎ Ｏ Ｔ Ｉ Ｆ  ✦ ✧\n╚════════════════════════════════════╝\n\n╭─「 🟢 ＳＴＡＴＵＳ: ＡＫＴＩＦ 」\n│ Claryn akan mengirim pengingat jadwal\n│ kuliah otomatis di 3 checkpoint waktu\n│ (H-30m, H-15m, dan tepat waktu).\n╰───────────────────────────\n\n{FOOTER}"
    )
}

pub fn notif_status_text(
    group_name: &str,
    global_enabled: bool,
    target: Option<&NotifTarget>,
) -> String {
    let is_muted = target.map(|t| !t.enabled).unwrap_or(false);
    let current_class = target
        .map(|t| t.class_name.as_str())
        .unwrap_or("Deteksi Otomatis / Sesuai Grup");
    let status_label = if !global_enabled {
        "MATI (global) 🔴"
    } else if is_muted {
        "DIBISUKAN DI GRUP INI 🔴"
    } else {
        "AUTO ON (Aktif Otomatis) 🟢"
    };
    let info = if global_enabled {
        "Semua pengingat perkuliahan **sudah aktif otomatis (Auto ON)** di setiap grup WhatsApp tanpa perlu diaktifkan manual!".to_string()
    } else {
        format!(
            "Auto-notif grup saat ini **MATI secara global** 🔴. Tidak ada pengingat yang dikirim ke grup mana pun sampai Kak Musa mengaktifkannya lagi dengan *{PREFIX}notif on*."
        )
    };
    format!(
        "╔════════════════════════════════════╗\n   ✧ ✦  Ａ Ｕ Ｔ Ｏ  Ｎ Ｏ Ｔ Ｉ Ｆ  ✦ ✧\n   « Sistem Pengingat Kuliah Claryn »\n╚════════════════════════════════════╝\n\n╭─「 🔔 ＳＴＡＴＵＳ  ＧＲＵＰ 」\n│ 🌸 *Status:* {status_label}\n│ 🏷️ *Grup:* {group_name}\n│ 🏫 *Fokus Kelas:* {current_class}\n╰───────────────────────────\n\n{info}\n\n╭─「 ⏰ ３  ＷＡＫＴＵ  ＰＥＮＧＩＮＧＡＴ 」\n│ 1. 🕒 *H-30 Menit* › _Persiapan awal materi & sarapan_\n│ 2. ⏳ *H-15 Menit* › _Persiapan ruangan & device_\n│ 3. 🔔 *Saat Dimulai* › _Tepat jam perkuliahan & absensi_\n╰───────────────────────────\n\n╭─「 ⚙️ ＰＥＮＧＡＴＵＲＡＮ  ＫＥＬＡＳ 」\n│ ⭔ *{PREFIX}notif kelas 2ia13* › _Kunci khusus 2IA13_\n│ ⭔ *{PREFIX}notif kelas 2ia14* › _Kunci khusus 2IA14_\n│ ⭔ *{PREFIX}notif kelas 2ia15* › _Kunci khusus 2IA15 (owner)_\n│ ⭔ *{PREFIX}notif mute* › _Bisukan di grup ini_\n│ ⭔ *{PREFIX}notif off* › _Matikan semua auto-notif (owner)_\n│ ⭔ *{PREFIX}notif on* › _Nyalakan lagi (owner)_\n╰───────────────────────────\n\n{FOOTER}"
    )
}

/// Jalankan satu aksi `.notif` terhadap store dan kembalikan teks balasan.
/// Urutan gerbang sama dengan notif.js: di PC selalu pemberitahuan khusus
/// grup, set kelas dan off khusus owner, mute boleh siapa saja, on hanya
/// butuh owner kalau saklar master sedang mati.
pub fn notif_execute(
    store: &NotifStore,
    action: &NotifAction,
    chat_jid: &str,
    group_name: &str,
    is_group: bool,
    sender_is_owner: bool,
) -> Result<String> {
    if !is_group {
        return Ok(notif_pc_notice_text(store.is_global_enabled()?));
    }
    match action {
        NotifAction::SetClass(chosen) => {
            if !sender_is_owner {
                return Ok(notif_need_owner_text());
            }
            if !VALID_CLASSES.contains(&chosen.as_str()) {
                return Ok(notif_invalid_class_text());
            }
            store.set_target(chat_jid, chosen, &format!("Grup: {group_name}"), true)?;
            Ok(notif_class_updated_text(chosen, group_name))
        }
        NotifAction::Off => {
            if !sender_is_owner {
                return Ok(notif_need_owner_text());
            }
            store.set_global_enabled(false)?;
            Ok(notif_off_text())
        }
        NotifAction::Mute => {
            store.disable_target(chat_jid)?;
            Ok(notif_mute_text())
        }
        NotifAction::On => {
            if !store.is_global_enabled()? {
                if !sender_is_owner {
                    return Ok(notif_need_owner_text());
                }
                store.set_global_enabled(true)?;
            }
            store.set_target(chat_jid, "ALL", &format!("Grup: {group_name}"), true)?;
            Ok(notif_on_text())
        }
        NotifAction::Status => {
            let target = store.get_target(chat_jid)?;
            Ok(notif_status_text(
                group_name,
                store.is_global_enabled()?,
                target.as_ref(),
            ))
        }
    }
}

// =========================================================================
// .password — porting password.js + passwordHelper.js
// =========================================================================

const PW_UPPERCASE: &str = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const PW_LOWERCASE: &str = "abcdefghijklmnopqrstuvwxyz";
const PW_NUMBERS: &str = "0123456789";
const PW_SYMBOLS: &str = "!@#$%^&*()_+-=[]{}|;:,.<>?";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PasswordData {
    pub password: String,
    pub length: usize,
    pub strength: &'static str,
    pub entropy_bits: u32,
    pub has_uppercase: bool,
    pub has_lowercase: bool,
    pub has_numbers: bool,
    pub has_symbols: bool,
}

/// Panjang dari argumen pertama, dijepit 12 sampai 64, default 16.
/// Sama seperti password.js.
pub fn parse_password_length(args: &[&str]) -> usize {
    match args.first() {
        Some(arg) if !arg.is_empty() && arg.chars().all(|c| c.is_ascii_digit()) => {
            arg.parse::<usize>().unwrap_or(16).clamp(12, 64)
        }
        _ => 16,
    }
}

/// Angka acak kriptografis di bawah `bound` dari /dev/urandom dengan
/// rejection sampling, padanan `crypto.randomInt` di passwordHelper.js.
/// Bot berjalan di Linux, jadi tidak perlu crate tambahan untuk ini.
fn random_below(bound: usize) -> std::io::Result<usize> {
    use std::io::Read;
    let bound = bound as u32;
    let limit = u32::MAX - (u32::MAX % bound);
    let mut file = std::fs::File::open("/dev/urandom")?;
    loop {
        let mut buf = [0u8; 4];
        file.read_exact(&mut buf)?;
        let value = u32::from_le_bytes(buf);
        if value < limit {
            return Ok((value % bound) as usize);
        }
    }
}

/// Generator password super kuat, semantik sama dengan
/// `generateSuperStrongPassword`: minimal 3 karakter dari tiap kelas,
/// sisa diisi dari pool gabungan, lalu Fisher-Yates shuffle CSPRNG.
pub fn generate_password(length: usize) -> std::io::Result<PasswordData> {
    let target = length.clamp(12, 64);
    let charsets = [PW_UPPERCASE, PW_LOWERCASE, PW_NUMBERS, PW_SYMBOLS];
    let pool: String = charsets.concat();
    let pool_chars: Vec<char> = pool.chars().collect();

    let mut chars: Vec<char> = Vec::with_capacity(target);
    for set in charsets {
        let set_chars: Vec<char> = set.chars().collect();
        for _ in 0..3 {
            chars.push(set_chars[random_below(set_chars.len())?]);
        }
    }
    while chars.len() < target {
        chars.push(pool_chars[random_below(pool_chars.len())?]);
    }
    for i in (1..chars.len()).rev() {
        let j = random_below(i + 1)?;
        chars.swap(i, j);
    }
    let password: String = chars.into_iter().take(target).collect();
    let entropy_bits = (target as f64 * (pool_chars.len() as f64).log2()).round() as u32;
    Ok(PasswordData {
        has_uppercase: password.chars().any(|c| c.is_ascii_uppercase()),
        has_lowercase: password.chars().any(|c| c.is_ascii_lowercase()),
        has_numbers: password.chars().any(|c| c.is_ascii_digit()),
        has_symbols: password.chars().any(|c| !c.is_ascii_alphanumeric()),
        password,
        length: target,
        strength: "SUPER STRONG",
        entropy_bits,
    })
}

pub fn password_reply_text(data: &PasswordData) -> String {
    let mark = |yes: bool| if yes { "✅" } else { "❌" };
    format!(
        "╔════════════════════════════════════╗\n   ✧ ✦  Ｐ Ａ Ｓ Ｓ Ｗ Ｏ Ｒ Ｄ  ✦ ✧\n   « Generator Password Super Kuat »\n╚════════════════════════════════════╝\n\n🎉 *Password Super Kuat Dihasilkan!*\n\n╭─「 🔐 ＤＥＴＡＩＬ  ＰＡＳＳＷＯＲＤ 」\n│ ⭔ 🔑 *Password:*\n│   `{}`\n│\n│ ⭔ 📏 *Panjang:* {} Karakter\n│ ⭔ 🛡️ *Keamanan:* {}\n│ ⭔ ⚡ *Entropi:* {} bit (Sangat Aman)\n│ ⭔ 🔠 *Kombinasi:*\n│   [A-Z] Kapital: {}\n│   [a-z] Kecil:   {}\n│   [0-9] Angka:   {}\n│   [!@#] Simbol:  {}\n╰───────────────────────────\n\n╭─「 📋 ＳＡＬＩＮ  ＣＥＰＡＴ 」\n{}\n╰───────────────────────────\n\n💡 *Tips:*\nKetik *{PREFIX}pw 24* untuk membuat password sepanjang 24 karakter (rentang: 12 - 64 karakter).\n\n{FOOTER}",
        data.password,
        data.length,
        data.strength,
        data.entropy_bits,
        mark(data.has_uppercase),
        mark(data.has_lowercase),
        mark(data.has_numbers),
        mark(data.has_symbols),
        data.password,
    )
}

/// Pemberitahuan di grup sesudah password dikirim ke PC pengirim.
pub fn password_group_notice_text(sender_number: &str) -> String {
    let who = if sender_number.is_empty() {
        "kamu"
    } else {
        sender_number
    };
    format!(
        "╔════════════════════════════════════╗\n   ✧ ✦  Ｐ Ａ Ｓ Ｓ Ｗ Ｏ Ｒ Ｄ  ✦ ✧\n   « Pengiriman Aman via PC »\n╚════════════════════════════════════╝\n\n🔐 *Password Super Kuat Terkirim!*\nHalo kak @{who}, password baru dengan enkripsi CSPRNG telah Claryn kirimkan langsung ke *Chat Pribadi (PC)* kamu demi menjaga privasi & keamanan! 🔒✨\n\n👉 Silakan cek WhatsApp pribadi kamu ya!"
    )
}

/// Tujuan PC untuk hasil password kalau command dipakai di grup, mengikuti
/// urutan `sendSecurePasswordResponse` di password.js: owner terverifikasi
/// dikirim ke JID owner dari env, selain itu ke nomor pengirim.
pub fn password_private_target(
    sender_jid: &str,
    sender_number: &str,
    sender_is_owner: bool,
    owners: &[String],
) -> String {
    if sender_is_owner {
        if let Some(owner) = owners.first() {
            return clean_jid(owner);
        }
    }
    if !sender_number.is_empty() {
        return phone_to_jid(sender_number);
    }
    clean_jid(sender_jid)
}

// =========================================================================
// .sherlock — porting sherlock.js (OSINT username, khusus owner)
// =========================================================================

pub const SHERLOCK_TIMEOUT_SECS: u64 = 6 * 60;

pub fn sherlock_owner_only_text() -> String {
    "⚠️ *Sherlock khusus owner ya, kak.*".to_string()
}

pub fn sherlock_usage_text() -> String {
    format!(
        "🔍 *SHERLOCK OSINT*\n\nPakai: `{PREFIX}sherlock <username>`\nContoh: `{PREFIX}sherlock endangadianto`\n\nScan 400+ situs, bisa 2-4 menit. Hasil dikirim otomatis ke chat ini."
    )
}

pub fn sherlock_invalid_username_text() -> String {
    "⚠️ Username tidak valid. Pakai huruf, angka, titik, underscore, atau strip saja (maks 40 karakter).".to_string()
}

/// Validasi username sama seperti regex `^[A-Za-z0-9._-]{1,40}$`.
pub fn valid_sherlock_username(username: &str) -> bool {
    !username.is_empty()
        && username.len() <= 40
        && username
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
}

pub fn sherlock_start_text(username: &str) -> String {
    format!(
        "🔍 *Sherlock mulai mencari \"{username}\"...*\n\nScan 400+ situs, bisa 2-4 menit. Hasilnya dikirim otomatis ke chat ini, Mas. Jangan kirim perintah lain dulu ya."
    )
}

/// Ambil baris hasil `[+] NamaSitus: https://...`, deduplikasi urutan
/// pertama dipertahankan, sama seperti `finish` di sherlock.js.
pub fn parse_sherlock_output(stdout: &str) -> Vec<String> {
    let mut found: Vec<String> = Vec::new();
    for line in stdout.lines() {
        let t = line.trim();
        let Some(body) = t.strip_prefix("[+]") else {
            continue;
        };
        let body = body.trim();
        if body.is_empty() || found.iter().any(|f| f == body) {
            continue;
        }
        found.push(body.to_string());
    }
    found
}

pub fn sherlock_timeout_text(username: &str, found: &[String]) -> String {
    let list = if found.is_empty() {
        "(belum ada)".to_string()
    } else {
        found
            .iter()
            .map(|s| format!("• {s}"))
            .collect::<Vec<_>>()
            .join("\n")
    };
    format!(
        "⏱️ *Sherlock \"{username}\" timeout (>6 menit).*\n\nSebagian hasil yang sempat ketemu ({}):\n{list}\n\nCoba lagi nanti ya, Mas.",
        found.len()
    )
}

pub fn sherlock_none_text(username: &str) -> String {
    format!(
        "🔍 *Sherlock \"{username}\" — tidak ditemukan di situs manapun.*\n\nCatatan: Sherlock kadang melewatkan akun yang sebenarnya ada (mis. Instagram pernah terlewat padahal akunnya ada). Tidak ketemu di sini bukan bukti akunnya tidak ada."
    )
}

pub fn sherlock_found_text(username: &str, found: &[String]) -> String {
    // WhatsApp batas ~65 ribu karakter; potong aman di 60 ribu, sama
    // seperti sherlock.js.
    let mut body = found
        .iter()
        .map(|s| format!("• {s}"))
        .collect::<Vec<_>>()
        .join("\n");
    if body.chars().count() > 60_000 {
        body = body.chars().take(60_000).collect::<String>() + "\n…(dipotong)";
    }
    format!(
        "🔍 *Sherlock \"{username}\" — ketemu di {} situs:*\n\n{body}\n\nCatatan: Sherlock kadang melewatkan akun yang sebenarnya ada. Cek manual situs besar bila perlu.",
        found.len()
    )
}

pub fn sherlock_error_text(username: &str, exit_code: i32, detail_tail: &str) -> String {
    let detail = if detail_tail.is_empty() {
        String::new()
    } else {
        format!("\nDetail: {detail_tail}")
    };
    format!("⚠️ Sherlock \"{username}\" error (exit {exit_code}).{detail}")
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SherlockOutcome {
    Found(Vec<String>),
    NoneFound,
    Timeout(Vec<String>),
    Error { exit_code: i32, detail_tail: String },
}

/// Jalankan tool Sherlock eksternal, padanan spawn di sherlock.js.
/// Path script dari env `BOTWA_SHERLOCK_SCRIPT` (tidak pernah ditulis di
/// kode). Sinkron dengan batas 6 menit; pemanggil menjalankannya di
/// thread terpisah supaya handler bot tidak terblokir, sama seperti
/// versi JS yang async di background.
pub fn run_sherlock(username: &str) -> std::io::Result<SherlockOutcome> {
    use std::io::Read;
    use std::process::{Command, Stdio};
    use std::time::{Duration, Instant};

    let script = std::env::var("BOTWA_SHERLOCK_SCRIPT").map_err(|_| {
        std::io::Error::new(
            std::io::ErrorKind::NotFound,
            "env BOTWA_SHERLOCK_SCRIPT belum diatur",
        )
    })?;
    let cwd = Path::new(&script)
        .parent()
        .map(|p| p.to_path_buf())
        .unwrap_or_else(|| std::path::PathBuf::from("."));
    let mut child = Command::new("bash")
        .arg(&script)
        .arg("--print-found")
        .arg("--timeout")
        .arg("15")
        .arg(username)
        .current_dir(cwd)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;

    let mut stdout_pipe = child.stdout.take().expect("stdout piped");
    let mut stderr_pipe = child.stderr.take().expect("stderr piped");
    let stdout_thread = std::thread::spawn(move || {
        let mut buf = String::new();
        let _ = stdout_pipe.read_to_string(&mut buf);
        buf
    });
    let stderr_thread = std::thread::spawn(move || {
        let mut buf = String::new();
        let _ = stderr_pipe.read_to_string(&mut buf);
        buf
    });

    let deadline = Instant::now() + Duration::from_secs(SHERLOCK_TIMEOUT_SECS);
    let status = loop {
        match child.try_wait()? {
            Some(status) => break Some(status),
            None if Instant::now() >= deadline => {
                let _ = child.kill();
                let _ = child.wait();
                break None;
            }
            None => std::thread::sleep(Duration::from_millis(200)),
        }
    };
    let stdout = stdout_thread.join().unwrap_or_default();
    let stderr = stderr_thread.join().unwrap_or_default();
    let found = parse_sherlock_output(&stdout);

    match status {
        None => Ok(SherlockOutcome::Timeout(found)),
        Some(status) => {
            let code = status.code().unwrap_or(-1);
            if code != 0 && !stdout.contains("[+]") {
                let source = if stderr.trim().is_empty() {
                    stdout.as_str()
                } else {
                    stderr.as_str()
                };
                let tail = source
                    .trim()
                    .lines()
                    .rev()
                    .take(3)
                    .collect::<Vec<_>>()
                    .into_iter()
                    .rev()
                    .collect::<Vec<_>>()
                    .join(" | ");
                Ok(SherlockOutcome::Error {
                    exit_code: code,
                    detail_tail: tail,
                })
            } else if found.is_empty() {
                Ok(SherlockOutcome::NoneFound)
            } else {
                Ok(SherlockOutcome::Found(found))
            }
        }
    }
}

// =========================================================================
// Tes
// =========================================================================

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_group() -> GroupInfo {
        GroupInfo {
            id: "120363000000000000@g.us".to_string(),
            subject: "Kelas 2IA13".to_string(),
            description: Some("Grup kuliah\nInformatika".to_string()),
            creation_unix: Some(1_700_000_000),
            creator_jid: Some("6281100000001@s.whatsapp.net".to_string()),
            participants: vec![
                Participant {
                    jid: "6281100000001@s.whatsapp.net".to_string(),
                    role: Role::SuperAdmin,
                },
                Participant {
                    jid: "6281100000002:3@s.whatsapp.net".to_string(),
                    role: Role::Admin,
                },
                Participant {
                    jid: "6281100000003@s.whatsapp.net".to_string(),
                    role: Role::Member,
                },
            ],
            is_bot_admin: true,
        }
    }

    #[test]
    fn jid_helpers_match_js() {
        assert_eq!(
            clean_jid("6281234567890:2@s.whatsapp.net"),
            "6281234567890@s.whatsapp.net"
        );
        assert_eq!(clean_jid("123456789012345:1@lid"), "123456789012345@lid");
        assert_eq!(
            jid_number("6281234567890:2@s.whatsapp.net"),
            "6281234567890"
        );
        assert!(is_group_jid("120363@g.us"));
        assert!(!is_group_jid("62812@s.whatsapp.net"));
        assert_eq!(phone_to_jid("081234567890"), "6281234567890@s.whatsapp.net");
        assert_eq!(
            phone_to_jid("6281234567890"),
            "6281234567890@s.whatsapp.net"
        );
        assert_eq!(phone_to_jid(""), "");
    }

    #[test]
    fn owner_gate_matches_by_number() {
        let owners = vec!["6281100000001@s.whatsapp.net".to_string()];
        assert!(is_owner("6281100000001:5@s.whatsapp.net", &owners));
        assert!(!is_owner("6281100000002@s.whatsapp.net", &owners));
        assert!(!is_owner("6281100000001@s.whatsapp.net", &[]));
        assert!(can_broadcast(true, false));
        assert!(can_broadcast(false, true));
        assert!(!can_broadcast(false, false));
    }

    #[test]
    fn group_mode_parsing_matches_js() {
        assert_eq!(parse_group_mode("hidetag", None), GroupMode::HideTag);
        assert_eq!(parse_group_mode("ht", None), GroupMode::HideTag);
        assert_eq!(
            parse_group_mode("group", Some("hidetag")),
            GroupMode::HideTag
        );
        assert_eq!(parse_group_mode("tagall", None), GroupMode::TagAll);
        assert_eq!(parse_group_mode("everyone", None), GroupMode::TagAll);
        assert_eq!(
            parse_group_mode("grup", Some("everyone")),
            GroupMode::TagAll
        );
        assert_eq!(parse_group_mode("infogrup", None), GroupMode::Info);
        assert_eq!(parse_group_mode("group", None), GroupMode::Info);
    }

    #[test]
    fn announcement_strips_mode_word_only() {
        assert_eq!(
            announcement_text(GroupMode::HideTag, "hidetag Besok libur"),
            "Besok libur"
        );
        assert_eq!(announcement_text(GroupMode::HideTag, "ht"), "");
        assert_eq!(
            announcement_text(GroupMode::TagAll, "everyone Kumpul jam 9"),
            "Kumpul jam 9"
        );
        // Kata yang hanya berawalan sama tidak boleh terpotong.
        assert_eq!(
            announcement_text(GroupMode::HideTag, "hidetagnya besok"),
            "hidetagnya besok"
        );
    }

    #[test]
    fn hidetag_and_tagall_mention_everyone() {
        let info = sample_group();
        let time = WibTime {
            hari: "Senin".to_string(),
            tanggal: "01 Januari 2024".to_string(),
            jam: "07:00:00".to_string(),
        };
        let (text, mentions) = hidetag_reply(&info, "6281100000002@s.whatsapp.net", "", &time);
        assert!(text.contains("Perhatian kepada seluruh anggota grup!"));
        assert!(text.contains("*Penerima:* 3 Anggota"));
        assert_eq!(mentions.len(), 3);
        // Suffix device dibersihkan di mention.
        assert!(mentions.contains(&"6281100000002@s.whatsapp.net".to_string()));

        let (text, mentions) = tagall_reply(&info, "6281100000002@s.whatsapp.net", "Kumpul", &time);
        assert!(text.contains("[01] @6281100000001 👑 [Owner]"));
        assert!(text.contains("[02] @6281100000002 🛡️ [Admin]"));
        assert!(text.contains("[03] @6281100000003"));
        assert_eq!(mentions.len(), 3);
    }

    #[test]
    fn infogrup_dashboard_matches_js_layout() {
        let info = sample_group();
        let (text, mentions) = infogrup_reply(&info);
        assert!(text.contains("*Nama Grup:* Kelas 2IA13"));
        assert!(text.contains("*Total Anggota:* 3 Orang"));
        assert!(text.contains("*Jumlah Admin:* 2 Orang"));
        assert!(text.contains("*Status Claryn:* Admin Grup 🛡️"));
        assert!(text.contains("│ Grup kuliah\n│ Informatika"));
        assert!(text.contains("Founder / Superadmin 👑"));
        assert!(text.contains(FOOTER));
        // Mention: 2 admin + pembuat grup.
        assert_eq!(mentions.len(), 3);
    }

    #[test]
    fn notif_action_parsing_matches_js() {
        assert_eq!(parse_notif_action(&[]), NotifAction::Status);
        assert_eq!(
            parse_notif_action(&["kelas", "2ia13"]),
            NotifAction::SetClass("2IA13".to_string())
        );
        assert_eq!(
            parse_notif_action(&["2ia14"]),
            NotifAction::SetClass("2IA14".to_string())
        );
        assert_eq!(parse_notif_action(&["off"]), NotifAction::Off);
        assert_eq!(parse_notif_action(&["mute"]), NotifAction::Mute);
        assert_eq!(parse_notif_action(&["on"]), NotifAction::On);
        assert_eq!(parse_notif_action(&["acak"]), NotifAction::Status);
    }

    fn temp_store() -> (std::path::PathBuf, NotifStore) {
        let mut path = std::env::temp_dir();
        path.push(format!(
            "botwa-rust-poc-notif-{}-{}.db",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let store = NotifStore::open(&path).expect("open notif store");
        (path, store)
    }

    #[test]
    fn notif_flow_gates_and_state() {
        let (path, store) = temp_store();
        let grup = "120363000000000000@g.us";

        // Default: saklar master nyala, status AUTO ON.
        let text = notif_execute(&store, &NotifAction::Status, grup, "2IA13", true, false).unwrap();
        assert!(text.contains("AUTO ON (Aktif Otomatis) 🟢"));

        // Set kelas bukan owner: ditolak, state tidak berubah.
        let text = notif_execute(
            &store,
            &NotifAction::SetClass("2IA13".to_string()),
            grup,
            "2IA13",
            true,
            false,
        )
        .unwrap();
        assert_eq!(text, notif_need_owner_text());
        assert!(store.get_target(grup).unwrap().is_none());

        // Owner set kelas: tersimpan.
        let text = notif_execute(
            &store,
            &NotifAction::SetClass("2IA13".to_string()),
            grup,
            "2IA13",
            true,
            true,
        )
        .unwrap();
        assert!(text.contains("*Target Kelas:* 2IA13"));
        assert_eq!(store.get_target(grup).unwrap().unwrap().class_name, "2IA13");

        // Mute boleh siapa saja.
        notif_execute(&store, &NotifAction::Mute, grup, "2IA13", true, false).unwrap();
        assert!(!store.get_target(grup).unwrap().unwrap().enabled);

        // Off khusus owner; sesudah mati, on butuh owner.
        notif_execute(&store, &NotifAction::Off, grup, "2IA13", true, true).unwrap();
        assert!(!store.is_global_enabled().unwrap());
        let text = notif_execute(&store, &NotifAction::On, grup, "2IA13", true, false).unwrap();
        assert_eq!(text, notif_need_owner_text());
        notif_execute(&store, &NotifAction::On, grup, "2IA13", true, true).unwrap();
        assert!(store.is_global_enabled().unwrap());

        // Di PC selalu pemberitahuan khusus grup.
        let text = notif_execute(
            &store,
            &NotifAction::Off,
            "6281100000001@s.whatsapp.net",
            "",
            false,
            true,
        )
        .unwrap();
        assert!(text.contains("ＫＨＵＳＵＳ  ＧＲＵＰ"));
        assert!(store.is_global_enabled().unwrap());

        let _ = std::fs::remove_file(&path);
        let _ = std::fs::remove_file(path.with_extension("db-wal"));
        let _ = std::fs::remove_file(path.with_extension("db-shm"));
    }

    #[test]
    fn password_length_clamped_like_js() {
        assert_eq!(parse_password_length(&[]), 16);
        assert_eq!(parse_password_length(&["24"]), 24);
        assert_eq!(parse_password_length(&["4"]), 12);
        assert_eq!(parse_password_length(&["999"]), 64);
        assert_eq!(parse_password_length(&["abc"]), 16);
    }

    #[test]
    fn generated_password_has_all_classes() {
        for length in [12, 16, 24, 64] {
            let data = generate_password(length).expect("generate");
            assert_eq!(data.password.chars().count(), length);
            assert_eq!(data.length, length);
            assert!(data.has_uppercase && data.has_lowercase);
            assert!(data.has_numbers && data.has_symbols);
            assert_eq!(data.strength, "SUPER STRONG");
        }
        // Entropi sama seperti JS: round(16 * log2(88)) = 103.
        assert_eq!(generate_password(16).unwrap().entropy_bits, 103);
    }

    #[test]
    fn password_private_target_order() {
        let owners = vec!["6281100000001@s.whatsapp.net".to_string()];
        assert_eq!(
            password_private_target("6281100000001@lid", "", true, &owners),
            "6281100000001@s.whatsapp.net"
        );
        assert_eq!(
            password_private_target("6281100000002@lid", "081100000002", false, &owners),
            "6281100000002@s.whatsapp.net"
        );
        assert_eq!(
            password_private_target("6281100000003@s.whatsapp.net", "", false, &owners),
            "6281100000003@s.whatsapp.net"
        );
    }

    #[test]
    fn sherlock_username_validation() {
        assert!(valid_sherlock_username("endangadianto"));
        assert!(valid_sherlock_username("a.b_c-d9"));
        assert!(!valid_sherlock_username(""));
        assert!(!valid_sherlock_username("ada spasi"));
        assert!(!valid_sherlock_username(&"a".repeat(41)));
    }

    #[test]
    fn sherlock_output_parsing_dedupes() {
        let stdout = "[*] Checking username x\n[+] GitHub: https://github.com/x\n[+] GitHub: https://github.com/x\n[+] GitLab: https://gitlab.com/x\n[-] Twitter: Not Found\n";
        assert_eq!(
            parse_sherlock_output(stdout),
            vec![
                "GitHub: https://github.com/x".to_string(),
                "GitLab: https://gitlab.com/x".to_string(),
            ]
        );
        assert!(parse_sherlock_output("tidak ada hasil").is_empty());
    }

    #[test]
    fn sherlock_texts_match_js() {
        assert!(sherlock_usage_text().contains(".sherlock <username>"));
        assert!(
            sherlock_found_text("x", &["GitHub: https://github.com/x".to_string()])
                .contains("ketemu di 1 situs")
        );
        assert!(sherlock_none_text("x").contains("tidak ditemukan di situs manapun"));
        assert!(sherlock_timeout_text("x", &[]).contains("(belum ada)"));
    }
}
