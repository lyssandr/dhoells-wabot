//! Uji coba porting dhoells-wabot (CLARYN) ke Rust.
//!
//! Command yang sudah diporting dan terhubung di dispatch:
//! ping, koin, klaim, topkoin, dadu, slot, rolet, kasino, rps, menu,
//! owner, badge, link, sticker, autostiker, togif, gambar, group, notif,
//! password, sherlock (beserta aliasnya masing-masing).
//!
//! Protokol WhatsApp ditanggung whatsapp-rust, ekonomi koin dan notif di
//! SQLite. Jalankan dengan `cargo run`, lalu pairing lewat QR yang
//! tercetak. Env yang dikenal: BOTWA_DATA_DIR, BOTWA_OWNER_JID,
//! BOTWA_OWNER_NAME, BOTWA_OWNER_LID, BOTWA_SHERLOCK_SCRIPT.

mod bank;
mod cmd_games;
mod cmd_group;
mod cmd_info;
mod cmd_media;
mod commands;
mod timefmt;

use anyhow::Result;
use bank::Bank;
use cmd_group::NotifStore;
use cmd_media::{AutoStickerState, AutoStikerArg, GambarAction};
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Instant, SystemTime, UNIX_EPOCH};
use whatsapp_rust::prelude::*;

struct State {
    bank: Bank,
    notif: NotifStore,
    autostiker: AutoStickerState,
    data_dir: PathBuf,
    started: Instant,
    owners: Vec<String>,
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// RNG kecil xorshift64* untuk roll game, cukup untuk kasino hiburan.
/// Hasilnya dipetakan ke [0,1) seperti Math.random() di JS.
struct Roll(u64);

impl Roll {
    fn new() -> Self {
        let seed = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos() as u64)
            .unwrap_or(0x9E37_79B9_7F4A_7C15)
            | 1;
        Self(seed)
    }

    fn next_f64(&mut self) -> f64 {
        let mut x = self.0;
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        self.0 = x;
        let v = x.wrapping_mul(0x2545_F491_4F6C_DD1D);
        (v >> 11) as f64 / (1u64 << 53) as f64
    }
}

/// Pisahkan teks command jadi (kata perintah huruf kecil, argumen, sisa teks).
fn split_command(text: &str) -> Option<(String, Vec<String>, String)> {
    let body = text.strip_prefix(commands::PREFIX)?.trim_start();
    let mut parts = body.splitn(2, char::is_whitespace);
    let name = parts.next()?.to_ascii_lowercase();
    if name.is_empty() {
        return None;
    }
    let rest = parts.next().unwrap_or("").trim().to_string();
    let args: Vec<String> = rest.split_whitespace().map(str::to_string).collect();
    Some((name, args, rest))
}

#[tokio::main]
async fn main() -> Result<()> {
    let data_dir = PathBuf::from(std::env::var("BOTWA_DATA_DIR").unwrap_or_else(|_| "data".into()));
    std::fs::create_dir_all(&data_dir)?;
    let state = Arc::new(State {
        bank: Bank::open(&data_dir.join("casino.db"))?,
        notif: NotifStore::open(&data_dir.join("notif.db"))?,
        autostiker: AutoStickerState::new(data_dir.join("autostiker.json")),
        data_dir: data_dir.clone(),
        started: Instant::now(),
        owners: cmd_group::owner_jids(),
    });
    let session_db = data_dir.join("whatsapp.db");
    let session_db = session_db
        .to_str()
        .ok_or_else(|| anyhow::anyhow!("path sesi tidak valid UTF-8"))?
        .to_string();

    let handler_state = Arc::clone(&state);
    let bot = Bot::builder()
        .with_backend(SqliteStore::open(&session_db).await?)
        .on_qr_code(|code, _timeout| async move {
            println!("Scan QR ini dengan WhatsApp (Perangkat tertaut):\n{code}");
        })
        .on_pair_code(|code, _timeout| async move {
            println!("Kode pairing: {code}");
        })
        .on_connected(|_client| async {
            println!("Terhubung ke WhatsApp. Bot Rust siap menerima command.");
        })
        .on_message(move |ctx| {
            let state = Arc::clone(&handler_state);
            async move {
                if let Err(e) = handle_message(&state, &ctx).await {
                    eprintln!("Handler error: {e}");
                }
            }
        })
        .build()
        .await?;

    let reason = bot.run().await;
    println!("Sesi berakhir: {reason:?}");
    Ok(())
}

async fn reply(ctx: &MessageContext, text: String) {
    if let Err(e) = ctx.reply_quoting(text).await {
        eprintln!("Gagal membalas: {e}");
    }
}

async fn handle_message(state: &State, ctx: &MessageContext) -> Result<()> {
    if ctx.info.source.is_from_me {
        return Ok(());
    }
    let Some(text) = ctx.message.text_content() else {
        return Ok(());
    };
    let sender = ctx.info.source.sender.to_string();
    let chat = ctx.info.source.chat.to_string();
    let is_group = cmd_group::is_group_jid(&chat);
    let is_owner = cmd_group::is_owner(&sender, &state.owners);
    let now = now_ms();

    // Command inti: ping, koin, klaim, topkoin.
    if let Some(command) = commands::parse_command(text) {
        let text_out = match command {
            "ping" => {
                let latency = (now - ctx.info.timestamp.as_millis()).max(1);
                commands::ping_reply(latency, state.started.elapsed().as_secs_f64())
            }
            "koin" => commands::koin_reply(&state.bank, &sender, None, now)?,
            "klaim" => commands::klaim_reply(&state.bank, &sender, None, now)?,
            "topkoin" => commands::topkoin_reply(&state.bank)?,
            _ => return Ok(()),
        };
        reply(ctx, text_out).await;
        return Ok(());
    }

    let Some((name, args, rest)) = split_command(text) else {
        return Ok(());
    };
    let arg = |i: usize| args.get(i).map(String::as_str);

    match name.as_str() {
        // Game kasino.
        "dadu" | "dice" | "slot" | "slots" | "rolet" | "roulette" | "roleta" => {
            let mut user = state.bank.get_user(&sender, None)?;
            let mut roll = Roll::new();
            let outcome = match name.as_str() {
                "dadu" | "dice" => {
                    let num = cmd_games::dadu_num(roll.next_f64());
                    cmd_games::dadu(user.coins, arg(0), arg(1), num)
                }
                "slot" | "slots" => {
                    let reels = [
                        cmd_games::slot_symbol(roll.next_f64()),
                        cmd_games::slot_symbol(roll.next_f64()),
                        cmd_games::slot_symbol(roll.next_f64()),
                    ];
                    let mut filler = || cmd_games::slot_symbol(roll.next_f64());
                    cmd_games::slot(user.coins, arg(0), reels, &mut filler)
                }
                _ => {
                    let num = cmd_games::rolet_num(roll.next_f64());
                    cmd_games::rolet(user.coins, arg(0), arg(1), num)
                }
            };
            let text_out = match outcome {
                cmd_games::GameReply::Invalid { text } => text,
                cmd_games::GameReply::Played(game) => {
                    state
                        .bank
                        .apply_game_result(&mut user, game.bet, game.payout)?;
                    game.text
                }
            };
            reply(ctx, text_out).await;
        }
        "kasino" | "casino" => {
            let user = state.bank.get_user(&sender, None)?;
            let top = state.bank.top(3)?;
            let lobby = cmd_games::kasino_lobby(&user, &top, now);
            reply(ctx, lobby.fallback_text.to_string()).await;
        }
        "rps" | "kuliah" | "rpskuliah" => {
            let text_out = match cmd_games::rps_reply(&rest) {
                cmd_games::RpsReply::List { text, .. } => text,
                cmd_games::RpsReply::NotFound { text } => text,
                cmd_games::RpsReply::Found { item, .. } => cmd_games::rps_missing_text(item),
            };
            reply(ctx, text_out).await;
        }
        // Menu dan info.
        "menu" | "help" | "start" | "allmenu" => {
            let msg = cmd_info::menu_message(state.started.elapsed().as_secs_f64(), is_owner);
            reply(ctx, msg.text).await;
        }
        "owner" | "creator" | "developer" | "pemilik" => {
            let text_out = match cmd_info::owner_contact_from_env() {
                Some(contact) => cmd_info::owner_reply(&contact),
                None => "Kontak owner belum diatur di bot Rust ini.".to_string(),
            };
            reply(ctx, text_out).await;
        }
        "badge" | "badgerealtime" => {
            let path = state.data_dir.join("badge.json");
            let mut badge_state: cmd_info::BadgeState = std::fs::read_to_string(&path)
                .ok()
                .and_then(|s| serde_json::from_str(&s).ok())
                .unwrap_or_default();
            let outcome = cmd_info::badge_outcome(is_owner, &name, &args, &badge_state, false);
            if let Some(enabled) = outcome.set_enabled {
                badge_state.enabled = enabled;
                if let Ok(json) = serde_json::to_string_pretty(&badge_state) {
                    let _ = std::fs::write(&path, json);
                }
            }
            reply(ctx, outcome.reply).await;
        }
        "link" | "links" | "web" | "uglink" | "grupwa" | "linkgrup" => {
            let path = state.data_dir.join("linksData.json");
            let data: Option<cmd_info::LinksData> = std::fs::read_to_string(&path)
                .ok()
                .and_then(|s| serde_json::from_str(&s).ok());
            let text_out = match data {
                Some(data) => {
                    let query = if rest.is_empty() {
                        None
                    } else {
                        Some(rest.as_str())
                    };
                    cmd_info::link_message(&data, query).text
                }
                None => "Data link belum diatur di bot Rust ini.".to_string(),
            };
            reply(ctx, text_out).await;
        }
        // Media. Jalur unduh media dari pesan yang di-quote menyusul
        // setelah tes pairing; teks bantuan dan keputusannya sudah sama.
        "sticker" | "s" | "stiker" | "sgif" | "stickergif" => {
            reply(ctx, cmd_media::sticker_help(None)).await;
        }
        "togif" | "gif" | "kegif" | "gifkan" => {
            reply(ctx, cmd_media::togif_help()).await;
        }
        "autostiker" | "autosticker" => {
            let text_out = if !is_owner {
                cmd_media::autostiker_denied_reply().to_string()
            } else {
                let where_text = cmd_media::autostiker_where(is_group, None);
                match cmd_media::parse_autostiker_arg(&rest) {
                    AutoStikerArg::On => {
                        state.autostiker.set(&chat, true);
                        cmd_media::autostiker_on_reply(&where_text, is_group)
                    }
                    AutoStikerArg::Off => {
                        state.autostiker.set(&chat, false);
                        cmd_media::autostiker_off_reply(&where_text)
                    }
                    AutoStikerArg::Status => cmd_media::autostiker_status_reply(
                        &where_text,
                        state.autostiker.is_on(&chat),
                    ),
                }
            };
            reply(ctx, text_out).await;
        }
        "gambar" | "image" | "gen" | "buatin" => {
            let text_out = match cmd_media::gambar_action(&rest, false) {
                GambarAction::Help => cmd_media::gambar_help(),
                GambarAction::AskEditInstruction => cmd_media::gambar_ask_edit_reply().to_string(),
                GambarAction::PromptTooLong => cmd_media::gambar_prompt_too_long_reply(),
                GambarAction::Edit | GambarAction::Generate => {
                    cmd_media::gambar_generate_start_reply(&rest)
                }
            };
            reply(ctx, text_out).await;
        }
        // Grup dan utilitas.
        "group" | "grup" | "tagall" | "hidetag" | "ht" | "everyone" | "infogrup" | "groupinfo"
        | "infogroup" => {
            if !is_group {
                reply(ctx, cmd_group::group_not_in_group_text()).await;
                return Ok(());
            }
            let mode = cmd_group::parse_group_mode(&name, arg(0));
            let info = cmd_group::fetch_group_info(&ctx.client, &ctx.info.source.chat, "")
                .await
                .map_err(|e| anyhow::anyhow!("fetch_group_info: {e}"))?;
            let sender_is_admin = info
                .participants
                .iter()
                .any(|p| p.jid == sender && p.role != cmd_group::Role::Member);
            let announcement = cmd_group::announcement_text(mode, text);
            let time = cmd_group::wib_now();
            let (text_out, mentions) = match mode {
                cmd_group::GroupMode::Info => cmd_group::infogrup_reply(&info),
                cmd_group::GroupMode::HideTag | cmd_group::GroupMode::TagAll => {
                    if !cmd_group::can_broadcast(sender_is_admin, is_owner) {
                        reply(ctx, cmd_group::group_broadcast_rejected_text(mode)).await;
                        return Ok(());
                    }
                    if mode == cmd_group::GroupMode::HideTag {
                        cmd_group::hidetag_reply(&info, &sender, &announcement, &time)
                    } else {
                        cmd_group::tagall_reply(&info, &sender, &announcement, &time)
                    }
                }
            };
            cmd_group::send_group_reply(&ctx.client, &ctx.info.source.chat, text_out, &mentions)
                .await
                .map_err(|e| anyhow::anyhow!("send_group_reply: {e}"))?;
        }
        "notif" | "reminder" | "autonotif" | "notifikasi" => {
            let arg_refs: Vec<&str> = args.iter().map(String::as_str).collect();
            let action = cmd_group::parse_notif_action(&arg_refs);
            let text_out =
                cmd_group::notif_execute(&state.notif, &action, &chat, "", is_group, is_owner)?;
            reply(ctx, text_out).await;
        }
        "password" | "pw" | "pass" | "keygen" | "passgen" => {
            let arg_refs: Vec<&str> = args.iter().map(String::as_str).collect();
            let length = cmd_group::parse_password_length(&arg_refs);
            let data = cmd_group::generate_password(length)?;
            reply(ctx, cmd_group::password_reply_text(&data)).await;
        }
        "sherlock" | "osint" | "lacak" | "cekusername" => {
            if !is_owner {
                reply(ctx, cmd_group::sherlock_owner_only_text()).await;
                return Ok(());
            }
            let username = rest.trim().to_string();
            if username.is_empty() {
                reply(ctx, cmd_group::sherlock_usage_text()).await;
                return Ok(());
            }
            if !cmd_group::valid_sherlock_username(&username) {
                reply(ctx, cmd_group::sherlock_invalid_username_text()).await;
                return Ok(());
            }
            reply(ctx, cmd_group::sherlock_start_text(&username)).await;
            let outcome = tokio::task::spawn_blocking(move || {
                cmd_group::run_sherlock(&username).map(|o| (username, o))
            })
            .await?;
            let text_out = match outcome {
                Ok((username, cmd_group::SherlockOutcome::Found(found))) => {
                    cmd_group::sherlock_found_text(&username, &found)
                }
                Ok((username, cmd_group::SherlockOutcome::NoneFound)) => {
                    cmd_group::sherlock_none_text(&username)
                }
                Ok((username, cmd_group::SherlockOutcome::Timeout(found))) => {
                    cmd_group::sherlock_timeout_text(&username, &found)
                }
                Ok((
                    username,
                    cmd_group::SherlockOutcome::Error {
                        exit_code,
                        detail_tail,
                    },
                )) => cmd_group::sherlock_error_text(&username, exit_code, &detail_tail),
                Err(e) => format!("Sherlock gagal jalan: {e}"),
            };
            reply(ctx, text_out).await;
        }
        _ => {}
    }
    Ok(())
}
