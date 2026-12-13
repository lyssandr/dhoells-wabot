//! Command kasino, diporting dari `src/commands/{dadu,slot,rolet,kasino}.js`
//! plus `src/utils/casinoCard.js`. Teks balasan, odds, payout, dan pesan
//! validasi disamakan kata per kata dengan versi JavaScript.
//!
//! Catatan penting soal `rps`: `src/commands/rps.js` BUKAN suit
//! (batu-gunting-kertas) dan bukan game kasino. Itu command dokumen RPS
//! kuliah Gunadarma (daftar 10 matkul semester 3 + kirim PDF). Yang
//! diporting di sini lookup dan teksnya; kirim dokumen PDF dan tombol
//! daftar interaktif adalah pekerjaan integrasi.
//!
//! Semua fungsi di sini murni: saldo + argumen + hasil acak masuk,
//! hasil permainan + teks balasan keluar. Keacakan disuntikkan pemanggil
//! (angka dadu/rolet, simbol reel) supaya bisa dites tanpa WhatsApp.
//! Mutasi saldo (coins/played/won/bet) tidak dilakukan di sini karena
//! `bank.rs` belum punya metode tulis generik; integrasi menerapkan
//! `bet`/`payout` dari `PlayedGame` lewat metode bank yang diusulkan
//! di laporan porting.
//!
//! Kartu HTML rich (richResponseMessage) ikut diporting sebagai string
//! murni, sama seperti `buildHtml` di JS: integrasi mencoba kirim kartu,
//! kalau gagal kirim `text` (jalur fallback yang sama dengan JS).

// Permukaan API diporting mendahului wiring live (tombol, media quote);
// dead_code di modul ini disengaja sampai jalur itu terhubung.
#![allow(dead_code)]
use crate::bank::{fmt, parse_bet, wait_text, User, CLAIM_BROKE_COOLDOWN_MS, CLAIM_COOLDOWN_MS};
use crate::commands::{FOOTER, PREFIX};

/// Hasil satu permainan yang valid. Saldo akhir sudah dihitung, tapi
/// belum ditulis ke bank; integrasi yang menulisnya sebelum balasan
/// dikirim, sama seperti urutan di JS.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PlayedGame {
    pub bet: i64,
    pub payout: i64,
    pub mult: i64,
    pub new_balance: i64,
    /// Teks fallback, persis teks `sendMessage` di JS saat kartu gagal.
    pub text: String,
    /// Kartu HTML rich, persis hasil `buildHtml` di JS.
    pub html: String,
    /// Judul kartu untuk pengirim rich, sama dengan argumen label di JS.
    pub html_title: &'static str,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum GameReply {
    /// Taruhan atau pilihan tidak valid; teksnya persis balasan JS.
    Invalid {
        text: String,
    },
    Played(PlayedGame),
}

/// Argumen taruhan ala JS: `args[0] ? args[0] : '100'`.
fn bet_arg(arg: Option<&str>) -> &str {
    match arg {
        Some(s) if !s.is_empty() => s,
        _ => "100",
    }
}

/// `Number(c)` secukupnya untuk parseChoice: heksadesimal `0x..` dan
/// angka desimal biasa. Yang tidak dikenal jadi None (NaN di JS).
fn js_number(c: &str) -> Option<f64> {
    if let Some(hex) = c.strip_prefix("0x").or_else(|| c.strip_prefix("0X")) {
        return i64::from_str_radix(hex, 16).ok().map(|v| v as f64);
    }
    c.parse::<f64>().ok().filter(|v| v.is_finite())
}

fn js_integer_in(c: &str, lo: i64, hi: i64) -> Option<i64> {
    let n = js_number(c)?;
    if n.fract() == 0.0 && n >= lo as f64 && n <= hi as f64 {
        Some(n as i64)
    } else {
        None
    }
}

/// Escape string untuk JSON hasil permainan, padanan JSON.stringify
/// untuk field teks (resultText, reels, final).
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

/// Porting `escapeHtml` di kasino.js.
fn escape_html(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

/// Porting `src/utils/casinoCard.js`: tema bersama kartu kasino.
mod card {
    pub const CSS: &str = r##"
*{margin:0;padding:0;box-sizing:border-box;-webkit-tap-highlight-color:transparent}
html,body{background:transparent;color:#fafaf9;font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif}
.wrap{padding:10px;display:flex;justify-content:center}
.game{position:relative;width:100%;max-width:360px;border-radius:22px;overflow:hidden;background:#0c0a09;box-shadow:0 24px 54px rgba(0,0,0,.65),0 0 0 1px rgba(255,255,255,.08)}
.game::before{content:'';position:absolute;inset:0;pointer-events:none;background:radial-gradient(90% 55% at 50% 0%,rgba(251,191,36,.10),transparent 70%)}
.in{position:relative;padding:20px 18px 16px}
.eyebrow{text-align:center;font-size:10px;font-weight:700;letter-spacing:.32em;color:#c9a227;text-transform:uppercase}
.logo{text-align:center;font-family:Georgia,'Times New Roman',serif;font-size:30px;line-height:1.1;font-weight:400;margin-top:6px}
.logo em{font-style:italic;color:#fbbf24}
.bal{text-align:center;font-size:11px;font-weight:600;letter-spacing:.18em;color:#a8a29e;text-transform:uppercase;margin-top:10px}
.bal b{color:#fbbf24}
.table{margin:14px -18px 0;padding:16px 18px;background:#1c1917;border-top:1px solid rgba(201,162,39,.22);border-bottom:1px solid rgba(0,0,0,.6)}
#msg{text-align:center;font-size:13.5px;line-height:1.55;min-height:21px;color:#d6d3d1;margin:12px 4px 0}
#msg b{color:#fbbf24}
#msg .win{color:#fbbf24;font-weight:700}
#msg .lose{color:#f87171;font-weight:700}
.help{text-align:center;font-size:11px;color:#78716c;margin-top:10px;line-height:1.6}
"##;

    pub fn shell(title: &str, body: &str, script: &str) -> String {
        format!(
            "<!doctype html>\n<html lang=\"id\">\n<head>\n<meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width,initial-scale=1,user-scalable=no\">\n<title>{title}</title>\n<style>{CSS}</style>\n</head>\n<body>\n<div class=\"wrap\"><div class=\"game\" id=\"game\">\n<div class=\"in\">\n{body}\n</div>\n</div></div>\n<script>(function(){{\n\"use strict\";\n{script}\n}})();</script>\n</body>\n</html>\n"
        )
    }
}

// ---------------------------------------------------------------------------
// .dadu — porting src/commands/dadu.js
// ---------------------------------------------------------------------------

pub const DADU_ALIASES: [&str; 1] = ["dice"];
pub const DADU_DESCRIPTION: &str = "Dadu 3D. Contoh: .dadu 100 besar · .dadu 100 5";

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DaduChoice {
    Besar,
    Kecil,
    Angka(i64),
}

impl DaduChoice {
    pub fn label(&self) -> String {
        match self {
            DaduChoice::Besar => "Besar (4–6)".to_string(),
            DaduChoice::Kecil => "Kecil (1–3)".to_string(),
            DaduChoice::Angka(n) => format!("Angka {n}"),
        }
    }

    fn wins(&self, num: i64) -> bool {
        match self {
            DaduChoice::Angka(n) => num == *n,
            DaduChoice::Besar => num >= 4,
            DaduChoice::Kecil => num <= 3,
        }
    }

    fn mult(&self) -> i64 {
        match self {
            DaduChoice::Angka(_) => 6,
            _ => 2,
        }
    }
}

/// Porting `parseChoice` di dadu.js.
pub fn dadu_parse_choice(raw: &str) -> Option<DaduChoice> {
    let c = raw.to_lowercase();
    let c = c.trim();
    match c {
        "besar" | "big" | "high" => Some(DaduChoice::Besar),
        "kecil" | "small" | "low" => Some(DaduChoice::Kecil),
        _ => js_integer_in(c, 1, 6).map(DaduChoice::Angka),
    }
}

/// Angka dadu dari roll [0,1), padanan `1 + Math.floor(Math.random() * 6)`.
pub fn dadu_num(roll: f64) -> i64 {
    1 + (roll * 6.0).floor() as i64
}

/// `.dadu` — `num` adalah hasil lemparan 1..=6 yang disuntikkan pemanggil.
pub fn dadu(balance: i64, bet: Option<&str>, choice: Option<&str>, num: i64) -> GameReply {
    let bet_res = parse_bet(Some(bet_arg(bet)), balance);
    let parsed_choice = match choice {
        Some(s) if !s.is_empty() => dadu_parse_choice(s),
        _ => Some(DaduChoice::Besar),
    };
    let (bet, choice) = match (bet_res, parsed_choice) {
        (Ok(bet), Some(choice)) => (bet, choice),
        (bet_res, _) => {
            let err = match bet_res {
                Err(e) => e,
                Ok(_) => "Pilihan tidak dikenal.".to_string(),
            };
            return GameReply::Invalid {
                text: format!(
                    "🎲 *Dadu*\n\n{err}\nSaldo kamu: {} koin.\n\nContoh:\n• `.dadu 100 besar` — besar (4–6) 2×\n• `.dadu 100 kecil` — kecil (1–3) 2×\n• `.dadu 100 5` — angka tepat 6×\n(tanpa taruhan = 100 koin, tanpa pilihan = Besar)",
                    fmt(balance)
                ),
            };
        }
    };
    let mult = if choice.wins(num) { choice.mult() } else { 0 };
    let payout = bet * mult;
    let new_balance = balance - bet + payout;
    let text = format!(
        "🎲 *Dadu* — hasil *{num}*\n\n{}\nSaldo: {} koin.",
        if mult > 0 {
            format!("MENANG {} koin ({mult}×)", fmt(payout))
        } else {
            "Kalah.".to_string()
        },
        fmt(new_balance)
    );
    GameReply::Played(PlayedGame {
        bet,
        payout,
        mult,
        new_balance,
        text,
        html: dadu_html(bet, &choice, num, mult, payout, new_balance),
        html_title: "Dadu · Kasino",
    })
}

const DADU_FINAL: [&str; 7] = [
    "",
    "rotateX(0deg) rotateY(0deg)",
    "rotateX(-90deg) rotateY(0deg)",
    "rotateX(0deg) rotateY(-90deg)",
    "rotateX(0deg) rotateY(90deg)",
    "rotateX(90deg) rotateY(0deg)",
    "rotateX(0deg) rotateY(180deg)",
];

fn dadu_face_html(n: usize, transform: &str) -> String {
    const PIPS: [&[usize]; 7] = [
        &[],
        &[4],
        &[0, 8],
        &[0, 4, 8],
        &[0, 2, 6, 8],
        &[0, 2, 4, 6, 8],
        &[0, 2, 3, 5, 6, 8],
    ];
    let mut cells = String::new();
    for i in 0..9 {
        cells.push_str(if PIPS[n].contains(&i) {
            "<span class=\"pip on\"></span>"
        } else {
            "<span class=\"pip\"></span>"
        });
    }
    format!("<div class=\"face\" style=\"transform:{transform}\"><div class=\"pips\">{cells}</div></div>")
}

fn dadu_cube_html() -> String {
    // Susunan sisi kubus sama dengan FACES di dadu.js:
    // front 1, right 3, back 6, left 4, top 2, bottom 5.
    let t = |d: i64| format!("rotateY({d}deg) translateZ(42px)");
    format!(
        "<div class=\"scene\"><div class=\"cube\" id=\"cube\">{}{}{}{}{}{}</div></div>",
        dadu_face_html(1, &t(0)),
        dadu_face_html(3, &t(90)),
        dadu_face_html(6, &t(180)),
        dadu_face_html(4, &t(-90)),
        dadu_face_html(2, "rotateX(90deg) translateZ(42px)"),
        dadu_face_html(5, "rotateX(-90deg) translateZ(42px)"),
    )
}

/// Porting `buildHtml` di dadu.js.
fn dadu_html(
    bet: i64,
    choice: &DaduChoice,
    num: i64,
    mult: i64,
    payout: i64,
    balance: i64,
) -> String {
    let win = mult > 0;
    let result_text = if win {
        format!("MENANG {} koin — dadu {num} ({mult}×)", fmt(payout))
    } else {
        format!("Dadu {num} — taruhan {} kalah.", choice.label())
    };
    let result_json = format!(
        "{{\"num\":{num},\"win\":{win},\"mult\":{mult},\"payout\":{payout},\"balance\":{balance},\"final\":\"{}\",\"resultText\":\"{}\"}}",
        DADU_FINAL[num as usize],
        json_escape(&result_text)
    );
    let body = format!(
        "<div class=\"eyebrow\">Kasino · Dadu</div>\n<div class=\"logo\">Da<em>du</em></div>\n<div class=\"bal\">Taruhan <b>{}</b> koin · {} · Saldo <b>{}</b></div>\n<div class=\"table\">{}</div>\n<div id=\"msg\">Dadu dilempar…</div>\n<div class=\"help\">Besar (4–6) / kecil (1–3) = 2× · angka tepat = 6×</div>",
        fmt(bet),
        choice.label(),
        fmt(balance),
        dadu_cube_html()
    );
    let script = format!(
        "var RESULT={result_json};\nvar c=document.getElementById(\"cube\");\nvar a=c.animate([{{transform:\"rotateX(0deg) rotateY(0deg) translateY(0)\"}},{{transform:\"rotateX(540deg) rotateY(720deg) translateY(-26px)\",offset:.6}},{{transform:RESULT.final+\" translateY(0)\"}}],{{duration:1700,easing:\"cubic-bezier(.15,.7,.2,1)\",fill:\"forwards\"}});\na.finished.then(function(){{var m=document.getElementById(\"msg\");m.innerHTML=RESULT.win?\"<span class=\\\"win\\\">\"+RESULT.resultText+\"</span>\":\"<span class=\\\"lose\\\">\"+RESULT.resultText+\"</span>\";if(RESULT.win)document.getElementById(\"game\").classList.add(\"win\")}});\nif(typeof window!==\"undefined\")window.__dadu={{result:RESULT}};"
    );
    let extra_css = "<style>.scene{width:84px;height:84px;margin:6px auto;perspective:520px}.cube{position:relative;width:84px;height:84px;transform-style:preserve-3d;will-change:transform}.face{position:absolute;inset:0;background:linear-gradient(145deg,#f8fafc,#cbd5e1);border-radius:14px;box-shadow:inset 0 0 0 1px rgba(0,0,0,.18);display:flex;align-items:center;justify-content:center}.pips{display:grid;grid-template-columns:repeat(3,14px);grid-template-rows:repeat(3,14px);gap:4px}.pip{width:14px;height:14px;border-radius:50%}.pip.on{background:#1c1917;box-shadow:inset 0 2px 3px rgba(0,0,0,.5)}.game.win{box-shadow:0 24px 54px rgba(0,0,0,.65),0 0 0 1px rgba(251,191,36,.55),0 0 42px rgba(251,191,36,.25)}</style>";
    card::shell("Dadu · Kasino", &format!("{extra_css}{body}"), &script)
}

// ---------------------------------------------------------------------------
// .slot — porting src/commands/slot.js
// ---------------------------------------------------------------------------

pub const SLOT_ALIASES: [&str; 1] = ["slots"];
pub const SLOT_DESCRIPTION: &str = "Slot 3 reel. Contoh: .slot 100";

/// (simbol, bobot, payout 3 sama) persis SYMBOLS di slot.js.
pub const SLOT_SYMBOLS: [(&str, i64, i64); 6] = [
    ("🍒", 5, 4),
    ("🍋", 5, 5),
    ("🔔", 4, 10),
    ("⭐", 3, 20),
    ("💎", 2, 40),
    ("7", 1, 100),
];
pub const SLOT_TOTAL_W: i64 = 20;

/// Padanan `spinSymbol` di slot.js: roll [0,1) jadi simbol berbobot.
pub fn slot_symbol(roll: f64) -> &'static str {
    let mut r = roll * SLOT_TOTAL_W as f64;
    for (sym, w, _) in SLOT_SYMBOLS {
        r -= w as f64;
        if r < 0.0 {
            return sym;
        }
    }
    "🍒"
}

fn slot_pay_for(sym: &str) -> i64 {
    SLOT_SYMBOLS
        .iter()
        .find(|(s, _, _)| *s == sym)
        .map(|(_, _, pay)| *pay)
        .unwrap_or(0)
}

/// Multiplier slot persis slot.js: 3 sama = payout simbol, dua reel
/// pertama sama = 2×. Pasangan di reel 2-3 saja TIDAK dibayar,
/// itu perilaku asli JS dan sengaja dipertahankan.
pub fn slot_mult(reels: [&str; 3]) -> i64 {
    if reels[0] == reels[1] && reels[1] == reels[2] {
        slot_pay_for(reels[0])
    } else if reels[0] == reels[1] {
        2
    } else {
        0
    }
}

/// `.slot` — `reels` hasil putaran yang disuntikkan pemanggil,
/// `filler` sumber simbol pengisi strip animasi di kartu HTML
/// (19 simbol acak per reel, sama seperti `reelStrip` di JS).
pub fn slot(
    balance: i64,
    bet: Option<&str>,
    reels: [&'static str; 3],
    filler: &mut dyn FnMut() -> &'static str,
) -> GameReply {
    let bet = match parse_bet(Some(bet_arg(bet)), balance) {
        Ok(bet) => bet,
        Err(err) => {
            return GameReply::Invalid {
                text: format!(
                    "🎰 *Slot*\n\n{err}\nSaldo kamu: {} koin.\n\nContoh: `.slot 100` (tanpa taruhan = 100 koin)",
                    fmt(balance)
                ),
            };
        }
    };
    let mult = slot_mult(reels);
    let payout = bet * mult;
    let new_balance = balance - bet + payout;
    let text = format!(
        "🎰 *Slot* — {} {} {}\n\n{}\nSaldo: {} koin.",
        reels[0],
        reels[1],
        reels[2],
        if mult > 0 {
            format!("MENANG {} koin ({mult}×)", fmt(payout))
        } else {
            "Belum beruntung.".to_string()
        },
        fmt(new_balance)
    );
    GameReply::Played(PlayedGame {
        bet,
        payout,
        mult,
        new_balance,
        text,
        html: slot_html(bet, reels, mult, payout, new_balance, filler),
        html_title: "Slot · Kasino",
    })
}

fn slot_cell(sym: &str) -> String {
    if sym == "7" {
        "<div class=\"cell seven\">7</div>".to_string()
    } else {
        format!("<div class=\"cell\">{sym}</div>")
    }
}

fn slot_reel_strip(result_sym: &str, filler: &mut dyn FnMut() -> &'static str) -> String {
    let mut out = String::new();
    for _ in 0..19 {
        out.push_str(&slot_cell(filler()));
    }
    out.push_str(&slot_cell(result_sym));
    out
}

/// Porting `buildHtml` di slot.js.
fn slot_html(
    bet: i64,
    reels: [&str; 3],
    mult: i64,
    payout: i64,
    balance: i64,
    filler: &mut dyn FnMut() -> &'static str,
) -> String {
    let win = mult > 0;
    let result_text = if win {
        if reels[0] == reels[1] && reels[1] == reels[2] {
            format!("MENANG {} koin — 3 × {} ({mult}×)", fmt(payout), reels[0])
        } else {
            format!("MENANG {} koin — 2 simbol sama (2×)", fmt(payout))
        }
    } else {
        "Belum beruntung — coba lagi.".to_string()
    };
    let result_json = format!(
        "{{\"reels\":[\"{}\",\"{}\",\"{}\"],\"win\":{win},\"mult\":{mult},\"payout\":{payout},\"balance\":{balance},\"resultText\":\"{}\"}}",
        json_escape(reels[0]),
        json_escape(reels[1]),
        json_escape(reels[2]),
        json_escape(&result_text)
    );
    let reels_html: String = reels
        .iter()
        .enumerate()
        .map(|(i, r)| {
            format!(
                "<div class=\"reel\"><div class=\"strip\" id=\"strip{i}\">{}</div></div>",
                slot_reel_strip(r, filler)
            )
        })
        .collect();
    let body = format!(
        "<div class=\"eyebrow\">Kasino · Slot</div>\n<div class=\"logo\">Slot <em>Machine</em></div>\n<div class=\"bal\">Taruhan <b>{}</b> koin · Saldo <b>{}</b></div>\n<div class=\"table\"><div class=\"reels\">{reels_html}</div></div>\n<div id=\"msg\">Memutar…</div>\n<div class=\"help\">3 × 7 = 100× · 💎 40× · ⭐ 20× · 🔔 10× · 🍋 5× · 🍒 4× · 2 sama = 2×</div>",
        fmt(bet),
        fmt(balance)
    );
    let script = format!(
        "var RESULT={result_json};\nfunction spinReel(i){{var el=document.getElementById(\"strip\"+i);var a=el.animate([{{transform:\"translateY(0)\"}},{{transform:\"translateY(-1596px)\"}}],{{duration:950+i*450,easing:\"cubic-bezier(.12,.75,.2,1)\",fill:\"forwards\"}});return a.finished}}\nPromise.all([spinReel(0),spinReel(1),spinReel(2)]).then(function(){{var m=document.getElementById(\"msg\");m.innerHTML=RESULT.win?\"<span class=\\\"win\\\">\"+RESULT.resultText+\"</span>\":\"<span class=\\\"lose\\\">\"+RESULT.resultText+\"</span>\";if(RESULT.win)document.getElementById(\"game\").classList.add(\"win\")}});\nif(typeof window!==\"undefined\")window.__slot={{result:RESULT}};"
    );
    let extra_css = "<style>.reels{display:flex;gap:10px;justify-content:center}.reel{width:84px;height:84px;overflow:hidden;border-radius:14px;background:#0c0a09;border:1px solid rgba(255,255,255,.12);box-shadow:inset 0 4px 14px rgba(0,0,0,.7)}.strip{will-change:transform}.cell{height:84px;display:flex;align-items:center;justify-content:center;font-size:46px;line-height:1}.cell.seven{font-family:Georgia,serif;font-weight:700;color:#fbbf24;font-size:52px}.game.win{box-shadow:0 24px 54px rgba(0,0,0,.65),0 0 0 1px rgba(251,191,36,.55),0 0 42px rgba(251,191,36,.25)}</style>";
    card::shell("Slot · Kasino", &format!("{extra_css}{body}"), &script)
}

// ---------------------------------------------------------------------------
// .rolet — porting src/commands/rolet.js
// ---------------------------------------------------------------------------

pub const ROLET_ALIASES: [&str; 2] = ["roulette", "roleta"];
pub const ROLET_DESCRIPTION: &str = "Roulette. Contoh: .rolet 100 merah · .rolet 100 17";

/// Urutan angka roda Eropa, persis ORDER di rolet.js.
pub const ROLET_ORDER: [i64; 37] = [
    0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33, 1, 20,
    14, 31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26,
];
pub const ROLET_RED: [i64; 18] = [
    1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36,
];
const ROLET_SEG: f64 = 360.0 / 37.0;

pub fn rolet_color(n: i64) -> &'static str {
    if n == 0 {
        "hijau"
    } else if ROLET_RED.contains(&n) {
        "merah"
    } else {
        "hitam"
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RoletChoice {
    Merah,
    Hitam,
    Genap,
    Ganjil,
    Rendah,
    Tinggi,
    Angka(i64),
}

impl RoletChoice {
    pub fn label(&self) -> String {
        match self {
            RoletChoice::Merah => "Merah".to_string(),
            RoletChoice::Hitam => "Hitam".to_string(),
            RoletChoice::Genap => "Genap".to_string(),
            RoletChoice::Ganjil => "Ganjil".to_string(),
            RoletChoice::Rendah => "1–18".to_string(),
            RoletChoice::Tinggi => "19–36".to_string(),
            RoletChoice::Angka(n) => format!("Angka {n}"),
        }
    }

    fn wins(&self, n: i64) -> bool {
        match self {
            RoletChoice::Angka(num) => n == *num,
            _ if n == 0 => false,
            RoletChoice::Merah => ROLET_RED.contains(&n),
            RoletChoice::Hitam => !ROLET_RED.contains(&n),
            RoletChoice::Genap => n % 2 == 0,
            RoletChoice::Ganjil => n % 2 == 1,
            RoletChoice::Rendah => (1..=18).contains(&n),
            RoletChoice::Tinggi => (19..=36).contains(&n),
        }
    }

    fn mult(&self) -> i64 {
        match self {
            RoletChoice::Angka(_) => 36,
            _ => 2,
        }
    }
}

/// Porting `parseChoice` di rolet.js.
pub fn rolet_parse_choice(raw: &str) -> Option<RoletChoice> {
    let c = raw.to_lowercase();
    let c = c.trim();
    match c {
        "merah" | "red" => Some(RoletChoice::Merah),
        "hitam" | "black" => Some(RoletChoice::Hitam),
        "genap" | "even" => Some(RoletChoice::Genap),
        "ganjil" | "odd" => Some(RoletChoice::Ganjil),
        "rendah" | "low" | "1-18" => Some(RoletChoice::Rendah),
        "tinggi" | "high" | "19-36" => Some(RoletChoice::Tinggi),
        _ => js_integer_in(c, 0, 36).map(RoletChoice::Angka),
    }
}

/// Angka rolet dari roll [0,1), padanan `Math.floor(Math.random() * 37)`.
pub fn rolet_num(roll: f64) -> i64 {
    (roll * 37.0).floor() as i64
}

/// `.rolet` — `num` adalah angka hasil 0..=36 yang disuntikkan pemanggil.
pub fn rolet(balance: i64, bet: Option<&str>, choice: Option<&str>, num: i64) -> GameReply {
    let bet_res = parse_bet(Some(bet_arg(bet)), balance);
    let parsed_choice = match choice {
        Some(s) if !s.is_empty() => rolet_parse_choice(s),
        _ => Some(RoletChoice::Merah),
    };
    let (bet, choice) = match (bet_res, parsed_choice) {
        (Ok(bet), Some(choice)) => (bet, choice),
        (bet_res, _) => {
            let err = match bet_res {
                Err(e) => e,
                Ok(_) => "Pilihan tidak dikenal.".to_string(),
            };
            return GameReply::Invalid {
                text: format!(
                    "🎡 *Roulette*\n\n{err}\nSaldo kamu: {} koin.\n\nContoh:\n• `.rolet 100 merah` — merah/hitam 2×\n• `.rolet 100 genap` — genap/ganjil 2×\n• `.rolet 100 17` — angka tepat 36×\n(tanpa taruhan = 100 koin, tanpa pilihan = Merah)",
                    fmt(balance)
                ),
            };
        }
    };
    let mult = if choice.wins(num) { choice.mult() } else { 0 };
    let payout = bet * mult;
    let new_balance = balance - bet + payout;
    let text = format!(
        "🎡 *Roulette* — bola berhenti di *{num}* ({})\n\n{}\nSaldo: {} koin.",
        rolet_color(num),
        if mult > 0 {
            format!("MENANG {} koin ({mult}×)", fmt(payout))
        } else {
            "Kalah.".to_string()
        },
        fmt(new_balance)
    );
    GameReply::Played(PlayedGame {
        bet,
        payout,
        mult,
        new_balance,
        text,
        html: rolet_html(bet, &choice, num, mult, payout, new_balance),
        html_title: "Roulette · Kasino",
    })
}

/// Porting `wheelSvg` di rolet.js. Koordinat diformat satu desimal;
/// pembulatan Rust bisa beda sepersepuluh piksel dari toFixed JS pada
/// nilai yang persis di tengah, murni kosmetik di SVG.
fn rolet_wheel_svg(size: f64) -> String {
    let cx = size / 2.0;
    let cy = size / 2.0;
    let r = size / 2.0 - 3.0;
    let rad = |d: f64| d * std::f64::consts::PI / 180.0;
    let mut parts = String::new();
    for (i, &n) in ROLET_ORDER.iter().enumerate() {
        let a0 = i as f64 * ROLET_SEG;
        let a1 = (i as f64 + 1.0) * ROLET_SEG;
        let x0 = cx + r * rad(a0).sin();
        let y0 = cy - r * rad(a0).cos();
        let x1 = cx + r * rad(a1).sin();
        let y1 = cy - r * rad(a1).cos();
        let fill = if n == 0 {
            "#166534"
        } else if ROLET_RED.contains(&n) {
            "#b91c1c"
        } else {
            "#292524"
        };
        parts.push_str(&format!(
            "<path d=\"M{cx} {cy} L{x0:.1} {y0:.1} A{r} {r} 0 0 1 {x1:.1} {y1:.1} Z\" fill=\"{fill}\" stroke=\"#0c0a09\" stroke-width=\"1\"/>"
        ));
        let mid = (i as f64 + 0.5) * ROLET_SEG;
        let tx = cx + r * 0.74 * rad(mid).sin();
        let ty = cy - r * 0.74 * rad(mid).cos();
        parts.push_str(&format!(
            "<text x=\"{tx:.1}\" y=\"{ty:.1}\" fill=\"#fafaf9\" font-size=\"11\" font-weight=\"700\" text-anchor=\"middle\" dominant-baseline=\"middle\" transform=\"rotate({mid:.1} {tx:.1} {ty:.1})\">{n}</text>"
        ));
    }
    parts.push_str("<circle cx=\"");
    parts.push_str(&cx.to_string());
    parts.push_str("\" cy=\"");
    parts.push_str(&cy.to_string());
    parts.push_str("\" r=\"34\" fill=\"#1c1917\" stroke=\"#c9a227\" stroke-width=\"2\"/>");
    parts.push_str(&format!(
        "<text x=\"{cx}\" y=\"{}\" fill=\"#fbbf24\" font-size=\"15\" font-weight=\"700\" text-anchor=\"middle\">✦</text>",
        cy + 4.0
    ));
    format!("<svg viewBox=\"0 0 {size} {size}\" width=\"{size}\" height=\"{size}\">{parts}</svg>")
}

/// Porting `buildHtml` di rolet.js.
fn rolet_html(
    bet: i64,
    choice: &RoletChoice,
    num: i64,
    mult: i64,
    payout: i64,
    balance: i64,
) -> String {
    let win = mult > 0;
    let idx = ROLET_ORDER.iter().position(|&x| x == num).unwrap_or(0) as f64;
    let mid = (idx + 0.5) * ROLET_SEG;
    let target_deg = 5.0 * 360.0 + (360.0 - mid);
    let color = rolet_color(num);
    let result_text = if win {
        format!(
            "MENANG {} koin — bola berhenti di {num} ({color}, {mult}×)",
            fmt(payout)
        )
    } else {
        format!(
            "Bola berhenti di {num} ({color}) — taruhan {} kalah.",
            choice.label()
        )
    };
    let result_json = format!(
        "{{\"num\":{num},\"win\":{win},\"mult\":{mult},\"payout\":{payout},\"balance\":{balance},\"targetDeg\":{target_deg},\"resultText\":\"{}\"}}",
        json_escape(&result_text)
    );
    let body = format!(
        "<div class=\"eyebrow\">Kasino · Roulette</div>\n<div class=\"logo\">Rou<em>lette</em></div>\n<div class=\"bal\">Taruhan <b>{}</b> koin · {} · Saldo <b>{}</b></div>\n<div class=\"table\"><div class=\"wheelwrap\"><div class=\"pointer\"></div><div class=\"wheel\" id=\"wheel\">{}</div></div></div>\n<div id=\"msg\">Roda berputar…</div>\n<div class=\"help\">Merah / hitam / genap / ganjil / 1–18 / 19–36 = 2× · angka tepat = 36×</div>",
        fmt(bet),
        choice.label(),
        fmt(balance),
        rolet_wheel_svg(300.0)
    );
    let script = format!(
        "var RESULT={result_json};\nvar w=document.getElementById(\"wheel\");\nvar a=w.animate([{{transform:\"rotate(0deg)\"}},{{transform:\"rotate(\"+RESULT.targetDeg+\"deg)\"}}],{{duration:3800,easing:\"cubic-bezier(.1,.7,.1,1)\",fill:\"forwards\"}});\na.finished.then(function(){{var m=document.getElementById(\"msg\");m.innerHTML=RESULT.win?\"<span class=\\\"win\\\">\"+RESULT.resultText+\"</span>\":\"<span class=\\\"lose\\\">\"+RESULT.resultText+\"</span>\";if(RESULT.win)document.getElementById(\"game\").classList.add(\"win\")}});\nif(typeof window!==\"undefined\")window.__rolet={{result:RESULT}};"
    );
    let extra_css = "<style>.wheelwrap{position:relative;width:300px;margin:0 auto}.wheel{width:300px;height:300px;border-radius:50%;box-shadow:0 14px 34px rgba(0,0,0,.7),0 0 0 4px #44403c;will-change:transform}.pointer{position:absolute;top:-4px;left:50%;transform:translateX(-50%);z-index:5;width:0;height:0;border-left:9px solid transparent;border-right:9px solid transparent;border-top:16px solid #fbbf24;filter:drop-shadow(0 2px 3px rgba(0,0,0,.6))}.game.win{box-shadow:0 24px 54px rgba(0,0,0,.65),0 0 0 1px rgba(251,191,36,.55),0 0 42px rgba(251,191,36,.25)}</style>";
    card::shell("Roulette · Kasino", &format!("{extra_css}{body}"), &script)
}

// ---------------------------------------------------------------------------
// .kasino — porting src/commands/kasino.js (lobi)
// ---------------------------------------------------------------------------

pub const KASINO_ALIASES: [&str; 1] = ["casino"];
pub const KASINO_DESCRIPTION: &str = "Lobi kasino: saldo, daftar game, dan pemain terkaya.";
pub const KASINO_FALLBACK_TEXT: &str =
    "🎰 Kasino tidak tersedia di perangkat ini. Coba klien WhatsApp terbaru.";

/// (id, nama, desc, cmd, detail) persis GAMES di kasino.js.
pub const KASINO_GAMES: [(&str, &str, &str, &str, &str); 3] = [
    (
        "slot",
        "Slot",
        "3 reel · hadiah sampai 100×",
        ".slot 100",
        "Tiga reel berputar dan berhenti satu per satu. 3 × 7 = 100× · 💎 40× · ⭐ 20× · 🔔 10× · 🍋 5× · 🍒 4× · 2 simbol sama = 2×. Tanpa taruhan = 100 koin.",
    ),
    (
        "rolet",
        "Roulette",
        "merah/hitam 2× · angka 36×",
        ".rolet 100 merah",
        "Roda Eropa 0–36 berputar dan berhenti di satu angka. Merah / hitam / genap / ganjil / 1–18 / 19–36 = 2× · angka tepat = 36×. Tanpa pilihan = Merah.",
    ),
    (
        "dadu",
        "Dadu",
        "besar/kecil 2× · angka tepat 6×",
        ".dadu 100 besar",
        "Satu dadu 3D dilempar. Besar (4–6) / kecil (1–3) = 2× · angka tepat = 6×. Tanpa pilihan = Besar.",
    ),
];

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct KasinoLobby {
    pub html: String,
    pub html_title: &'static str,
    /// Teks kalau kartu rich gagal dikirim, persis fallback kasino.js.
    pub fallback_text: &'static str,
}

/// `.kasino` — `top` adalah hasil `bank.top(3)`, `now_ms` untuk baris
/// klaim harian. Demo slot di kartu murni sisi klien, tanpa koin,
/// sama seperti aslinya.
pub fn kasino_lobby(user: &User, top: &[User], now_ms: i64) -> KasinoLobby {
    KasinoLobby {
        html: kasino_html(user, top, now_ms),
        html_title: "Kasino · Claryn",
        fallback_text: KASINO_FALLBACK_TEXT,
    }
}

/// Porting `buildHtml` di kasino.js.
fn kasino_html(u: &User, top_list: &[User], now_ms: i64) -> String {
    let cooldown = if u.coins < 100 {
        CLAIM_BROKE_COOLDOWN_MS
    } else {
        CLAIM_COOLDOWN_MS
    };
    let wait = cooldown - (now_ms - u.last_claim_ms);
    let claim_line = if wait > 0 {
        format!("Klaim harian tersedia dalam {}", wait_text(wait))
    } else {
        "Klaim harian tersedia — ketik .klaim".to_string()
    };
    let rows: String = KASINO_GAMES
        .iter()
        .map(|(id, name, desc, cmd, detail)| {
            format!(
                "<div class=\"grow\" data-game=\"{id}\"><div class=\"grow-head\"><div><div class=\"grow-name\">{name}</div><div class=\"grow-desc\">{desc}</div></div><div class=\"grow-cmd\">{cmd}</div><div class=\"chev\">›</div></div><div class=\"grow-detail\">{detail}</div></div>"
            )
        })
        .collect();
    let top_rows = if top_list.is_empty() {
        "<div style=\"font-size:12px;color:#78716c\">Belum ada pemain.</div>".to_string()
    } else {
        top_list
            .iter()
            .enumerate()
            .map(|(i, t)| {
                format!(
                    "<div style=\"display:flex;justify-content:space-between;padding:6px 0;font-size:12.5px\"><span>{}. {}</span><b style=\"color:#fbbf24\">{}</b></div>",
                    i + 1,
                    escape_html(&t.name),
                    fmt(t.coins)
                )
            })
            .collect::<String>()
    };
    let body = format!(
        "<div class=\"eyebrow\">Kasino · Claryn</div>\n<div class=\"logo\">Kasi<em>no</em></div>\n<div class=\"bal\"><span class=\"coin\"></span> Saldo <b>{}</b> koin</div>\n<div class=\"table\"><div class=\"demo\"><div class=\"demo-label\">Demo · putar gratis, tanpa koin</div><div class=\"dreels\"><div class=\"dreel\"><div class=\"dstrip\" id=\"dstrip0\"><div class=\"dcell\">⭐</div></div></div><div class=\"dreel\"><div class=\"dstrip\" id=\"dstrip1\"><div class=\"dcell\">💎</div></div></div><div class=\"dreel\"><div class=\"dstrip\" id=\"dstrip2\"><div class=\"dcell\">🍒</div></div></div></div><button class=\"btn gold\" id=\"demoBtn\">Putar Demo</button><div class=\"demo-res\" id=\"demoRes\">Ketuk Putar Demo untuk coba.</div></div>{rows}</div>\n<div id=\"msg\">{claim_line}</div>\n<div style=\"margin-top:12px\"><div style=\"font-size:10px;font-weight:700;letter-spacing:.22em;color:#78716c;text-transform:uppercase;margin-bottom:4px\">Pemain Terkaya</div>{top_rows}</div>\n<div class=\"help\">Ketuk baris game untuk lihat aturan. Ketuk menu Kasino sekali untuk langsung main (taruhan 100).<br>Koin virtual — hanya untuk hiburan, bukan uang asli.</div>",
        fmt(u.coins)
    );
    let extra_css = concat!(
        "<style>",
        ".coin{display:inline-block;width:16px;height:16px;border-radius:50%;background:radial-gradient(circle at 35% 35%,#fef3c7,#fbbf24 55%,#b45309);vertical-align:-2px;animation:coinflip 2.6s ease-in-out infinite}",
        "@keyframes coinflip{0%,100%{transform:rotateY(0)}50%{transform:rotateY(180deg)}}",
        ".demo{text-align:center;padding:4px 0 12px;border-bottom:1px solid rgba(255,255,255,.07);margin-bottom:4px}",
        ".demo-label{font-size:10px;font-weight:700;letter-spacing:.22em;color:#78716c;text-transform:uppercase;margin-bottom:10px}",
        ".dreels{display:flex;gap:8px;justify-content:center;margin-bottom:12px}",
        ".dreel{width:52px;height:52px;overflow:hidden;border-radius:10px;background:#0c0a09;border:1px solid rgba(255,255,255,.12);box-shadow:inset 0 4px 10px rgba(0,0,0,.7)}",
        ".dcell{height:52px;display:flex;align-items:center;justify-content:center;font-size:30px;line-height:1}",
        ".demo-res{font-size:12px;color:#a8a29e;margin-top:10px;min-height:16px}",
        ".btn{border:none;border-radius:999px;padding:11px 22px;font:inherit;font-size:12px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;cursor:pointer;min-height:44px}",
        ".btn.gold{background:#fbbf24;color:#1c1917}",
        ".btn:disabled{opacity:.4}",
        ".grow{border-bottom:1px solid rgba(255,255,255,.07);cursor:pointer}",
        ".grow-head{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:11px 0}",
        ".grow-name{font-size:13.5px;font-weight:700}",
        ".grow-desc{font-size:11px;color:#a8a29e;margin-top:2px}",
        ".grow-cmd{font-size:12px;font-weight:700;color:#fbbf24;white-space:nowrap}",
        ".chev{font-size:18px;color:#78716c;transition:transform .25s}",
        ".grow.open .chev{transform:rotate(90deg);color:#fbbf24}",
        ".grow-detail{display:none;font-size:12px;line-height:1.65;color:#d6d3d1;padding:0 0 12px}",
        ".grow.open .grow-detail{display:block}",
        "</style>"
    );
    let script = r##"var SYMS=["🍒","🍋","🔔","⭐","💎"];
function rndSym(){return SYMS[Math.floor(Math.random()*SYMS.length)]}
var demoBtn=document.getElementById("demoBtn");
if(demoBtn)demoBtn.addEventListener("click",function(){
  if(demoBtn.disabled)return; demoBtn.disabled=true;
  var res=document.getElementById("demoRes"); res.textContent="Memutar…";
  var fin=[];
  for(var i=0;i<3;i++){
    var strip=document.getElementById("dstrip"+i);
    var items=""; for(var k=0;k<11;k++)items+='<div class="dcell">'+rndSym()+"</div>";
    var f=rndSym(); fin.push(f); items+='<div class="dcell">'+f+"</div>";
    strip.innerHTML=items;
    strip.animate([{transform:"translateY(0)"},{transform:"translateY(-572px)"}],{duration:700+i*300,easing:"cubic-bezier(.12,.75,.2,1)",fill:"forwards"});
  }
  setTimeout(function(){
    res.textContent=(fin[0]===fin[1]&&fin[1]===fin[2])?"3 × "+fin[0]+" — demo! Coba yang asli: .slot 100":"Belum beruntung — ini demo, tanpa koin.";
    demoBtn.disabled=false;
  },1500);
});
var grows=document.querySelectorAll(".grow");
for(var g=0;g<grows.length;g++)grows[g].addEventListener("click",function(){this.classList.toggle("open")});
if(typeof window!=="undefined")window.__kasino={games:["slot","rolet","dadu"]};"##;
    card::shell("Kasino · Claryn", &format!("{extra_css}{body}"), script)
}

// ---------------------------------------------------------------------------
// .rps — porting src/commands/rps.js (dokumen RPS kuliah, BUKAN game)
// ---------------------------------------------------------------------------

pub const RPS_ALIASES: [&str; 2] = ["kuliah", "rpskuliah"];
pub const RPS_DESCRIPTION: &str =
    "RPS Semester 3 S1 Informatika — daftar & kirim file PDF resmi Gunadarma";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RpsItem {
    pub n: i64,
    pub kode: &'static str,
    pub nama: &'static str,
    pub file: &'static str,
    pub kunci: &'static [&'static str],
}

/// Persis RPS_LIST di rps.js. File PDF ada di MATKUL/RPS/ di repo JS;
/// integrasi yang memeriksa keberadaan file dan mengirim dokumennya.
pub const RPS_LIST: [RpsItem; 10] = [
    RpsItem {
        n: 1,
        kode: "IT045203",
        nama: "Algoritma dan Pemrograman 3",
        file: "RPS_Algoritma_dan_Pemrograman_3_IT045203.pdf",
        kunci: &["ap3", "algoritma", "alpro", "pemrograman 3"],
    },
    RpsItem {
        n: 2,
        kode: "AK045238",
        nama: "Informatika Kesehatan",
        file: "RPS_Informatika_Kesehatan_AK045238.pdf",
        kunci: &["inforkes", "kesehatan"],
    },
    RpsItem {
        n: 3,
        kode: "PB045202",
        nama: "Legal Aspek Produk TI & Komunikasi",
        file: "RPS_Legal_Aspek_Produk_TI_PB045202.pdf",
        kunci: &["legal", "hak cipta"],
    },
    RpsItem {
        n: 4,
        kode: "IT045219",
        nama: "Organisasi Sistem Komputer",
        file: "RPS_Organisasi_Sistem_Komputer_IT045219.pdf",
        kunci: &["osk", "organisasi"],
    },
    RpsItem {
        n: 5,
        kode: "IT045229",
        nama: "Struktur Data",
        file: "RPS_Struktur_Data_IT045229.pdf",
        kunci: &["strukdat", "struktur data"],
    },
    RpsItem {
        n: 6,
        kode: "IT045243",
        nama: "Pengantar Sains Data",
        file: "RPS_Pengantar_Sains_Data_IT045243.pdf",
        kunci: &["sains", "sains data", "psd"],
    },
    RpsItem {
        n: 7,
        kode: "IT045215",
        nama: "Matematika Informatika 3",
        file: "RPS_Matematika_Informatika_3_IT045215.pdf",
        kunci: &["matin", "matin 3", "matematika informatika"],
    },
    RpsItem {
        n: 8,
        kode: "IT045217",
        nama: "Matematika Lanjut 1",
        file: "RPS_Matematika_Lanjut_1_IT045217.pdf",
        kunci: &["matlan", "matlan 1", "matematika lanjut"],
    },
    RpsItem {
        n: 9,
        kode: "IT045227",
        nama: "Statistika 1",
        file: "RPS_Statistika_1_IT045227.pdf",
        kunci: &["statistika", "stat"],
    },
    RpsItem {
        n: 10,
        kode: "IT000203",
        nama: "Komputasi Big Data",
        file: "RPS_Komputasi_Big_Data_IT000203.pdf",
        kunci: &["big data", "bigdata"],
    },
];

/// `parseInt(s, 10)` secukupnya, termasuk quirk-nya: "1abc" jadi 1,
/// "0x2" jadi 2 (heksadesimal otomatis), tanpa digit jadi None (NaN).
fn js_parse_int(s: &str) -> Option<i64> {
    let bytes = s.as_bytes();
    let mut i = 0;
    let mut sign = 1i64;
    if i < bytes.len() && (bytes[i] == b'+' || bytes[i] == b'-') {
        if bytes[i] == b'-' {
            sign = -1;
        }
        i += 1;
    }
    if s[i..].starts_with("0x") || s[i..].starts_with("0X") {
        let digits: String = s[i + 2..]
            .chars()
            .take_while(|c| c.is_ascii_hexdigit())
            .collect();
        if digits.is_empty() {
            return None;
        }
        return i64::from_str_radix(&digits, 16).ok().map(|v| sign * v);
    }
    let digits: String = s[i..].chars().take_while(|c| c.is_ascii_digit()).collect();
    if digits.is_empty() {
        return None;
    }
    digits.parse::<i64>().ok().map(|v| sign * v)
}

/// Porting `cariRps` di rps.js. Nomor di luar 1..=10 tidak jatuh ke
/// pencarian kata kunci, sama seperti aslinya.
pub fn cari_rps(q: &str) -> Option<&'static RpsItem> {
    let s = q.trim().to_lowercase();
    if s.is_empty() {
        return None;
    }
    if let Some(num) = js_parse_int(&s) {
        return RPS_LIST.iter().find(|x| x.n == num);
    }
    RPS_LIST.iter().find(|x| {
        x.kode.to_lowercase() == s
            || x.nama.to_lowercase().contains(&s)
            || x.kunci.iter().any(|k| s.contains(k) || k.contains(&s))
    })
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RpsRow {
    pub header: String,
    pub title: &'static str,
    pub description: String,
    pub id: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RpsReply {
    /// Tanpa query: daftar 10 matkul. Integrasi membungkusnya jadi
    /// tombol daftar interaktif seperti `kirimDaftar` di JS.
    List {
        title: &'static str,
        text: String,
        footer: &'static str,
        list_button_title: &'static str,
        section_title: &'static str,
        rows: Vec<RpsRow>,
    },
    NotFound {
        text: String,
    },
    /// Ketemu: integrasi memeriksa file PDF lalu mengirim dokumen
    /// dengan caption ini, atau teks `rps_missing_text` kalau belum ada.
    Found {
        item: &'static RpsItem,
        caption: String,
    },
}

/// `.rps` — query adalah sisa teks pesan sesudah command, sama seperti
/// `text` di execute rps.js (bisa multi kata, mis. "struktur data").
pub fn rps_reply(query: &str) -> RpsReply {
    let q = query.trim();
    if q.is_empty() {
        let daftar: Vec<String> = RPS_LIST
            .iter()
            .map(|x| format!("{}. *{}* ({})", x.n, x.nama, x.kode))
            .collect();
        let rows = RPS_LIST
            .iter()
            .map(|x| RpsRow {
                header: format!("📄 {}", x.kode),
                title: x.nama,
                description: format!(
                    "RPS resmi Gunadarma • ketik {PREFIX}rps {} untuk file PDF",
                    x.n
                ),
                id: format!("{PREFIX}rps {}", x.n),
            })
            .collect();
        return RpsReply::List {
            title: "📚 RPS KULIAH",
            text: format!(
                "*RPS Semester 3 — S1 Informatika*\nRencana Pembelajaran Semester resmi dari portal rps.gunadarma.ac.id. Berlaku untuk semua kelas paralel (2IA13, 2IA14, 2IA15).\n\n{}\n\nPilih dari daftar di bawah, atau ketik langsung:\n• *{PREFIX}rps 1* sampai *{PREFIX}rps 10*\n• *{PREFIX}rps ap3* / *{PREFIX}rps strukdat* / *{PREFIX}rps sains* dll.",
                daftar.join("\n")
            ),
            footer: FOOTER,
            list_button_title: "📋 PILIH RPS",
            section_title: "📚 RPS Semester 3 — S1 Informatika",
            rows,
        };
    }
    match cari_rps(q) {
        None => RpsReply::NotFound {
            text: format!(
                "⚠️ RPS \"{q}\" nggak ketemu, kak.\n\nKetik *{PREFIX}rps* untuk lihat daftar 10 matkul semester 3, atau coba kata kunci lain (mis. *{PREFIX}rps ap3*, *{PREFIX}rps osk*, *{PREFIX}rps sains*)."
            ),
        },
        Some(item) => RpsReply::Found {
            item,
            caption: format!(
                "📚 *RPS — {}*\nKode: {} • Semester 3 • S1 Informatika\nSumber: portal resmi rps.gunadarma.ac.id\nBerlaku untuk semua kelas paralel (2IA13, 2IA14, 2IA15).",
                item.nama, item.kode
            ),
        },
    }
}

/// Teks kalau file PDF belum ada di bot, persis rps.js.
pub fn rps_missing_text(item: &RpsItem) -> String {
    format!(
        "⚠️ File RPS *{}* belum tersedia di bot, kak. Coba lagi nanti ya.",
        item.nama
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn played(reply: GameReply) -> PlayedGame {
        match reply {
            GameReply::Played(g) => g,
            GameReply::Invalid { text } => panic!("expected played, got invalid: {text}"),
        }
    }

    fn invalid_text(reply: GameReply) -> String {
        match reply {
            GameReply::Invalid { text } => text,
            GameReply::Played(g) => panic!("expected invalid, got played: {g:?}"),
        }
    }

    // --- dadu ---

    #[test]
    fn dadu_besar_win_pays_2x_and_text() {
        let g = played(dadu(1000, Some("100"), Some("besar"), 5));
        assert_eq!(g.bet, 100);
        assert_eq!(g.mult, 2);
        assert_eq!(g.payout, 200);
        assert_eq!(g.new_balance, 1100);
        assert_eq!(
            g.text,
            "🎲 *Dadu* — hasil *5*\n\nMENANG 200 koin (2×)\nSaldo: 1.100 koin."
        );
        assert_eq!(g.html_title, "Dadu · Kasino");
    }

    #[test]
    fn dadu_kecil_lose_text_and_zero_payout() {
        let g = played(dadu(1000, Some("100"), Some("kecil"), 6));
        assert_eq!(g.mult, 0);
        assert_eq!(g.payout, 0);
        assert_eq!(g.new_balance, 900);
        assert_eq!(g.text, "🎲 *Dadu* — hasil *6*\n\nKalah.\nSaldo: 900 koin.");
    }

    #[test]
    fn dadu_angka_exact_pays_6x() {
        let g = played(dadu(1000, Some("100"), Some("5"), 5));
        assert_eq!(g.mult, 6);
        assert_eq!(g.payout, 600);
        assert_eq!(g.new_balance, 1500);
        // Angka tepat yang meleset tetap kalah penuh.
        let g = played(dadu(1000, Some("100"), Some("5"), 4));
        assert_eq!(g.payout, 0);
        assert_eq!(g.new_balance, 900);
    }

    #[test]
    fn dadu_defaults_bet_100_choice_besar() {
        let g = played(dadu(1000, None, None, 4));
        assert_eq!(g.bet, 100);
        assert_eq!(g.payout, 200);
        // String kosong juga jatuh ke default, sama seperti JS.
        let g = played(dadu(1000, Some(""), Some(""), 3));
        assert_eq!(g.bet, 100);
        assert_eq!(g.payout, 0);
    }

    #[test]
    fn dadu_invalid_choice_text() {
        let text = invalid_text(dadu(1000, Some("100"), Some("tengah"), 3));
        assert_eq!(
            text,
            "🎲 *Dadu*\n\nPilihan tidak dikenal.\nSaldo kamu: 1.000 koin.\n\nContoh:\n• `.dadu 100 besar` — besar (4–6) 2×\n• `.dadu 100 kecil` — kecil (1–3) 2×\n• `.dadu 100 5` — angka tepat 6×\n(tanpa taruhan = 100 koin, tanpa pilihan = Besar)"
        );
    }

    #[test]
    fn dadu_invalid_bet_text() {
        // Di bawah taruhan minimal.
        let text = invalid_text(dadu(1000, Some("5"), Some("besar"), 3));
        assert!(text.contains("Taruhan minimal 10 koin."));
        assert!(text.contains("Saldo kamu: 1.000 koin."));
        // Melebihi saldo.
        let text = invalid_text(dadu(1000, Some("2000"), Some("besar"), 3));
        assert!(text.contains("Saldo tidak cukup. Saldo kamu 1.000 koin."));
    }

    #[test]
    fn dadu_parse_choice_aliases() {
        assert_eq!(dadu_parse_choice("BIG"), Some(DaduChoice::Besar));
        assert_eq!(dadu_parse_choice(" low "), Some(DaduChoice::Kecil));
        assert_eq!(dadu_parse_choice("6"), Some(DaduChoice::Angka(6)));
        assert_eq!(dadu_parse_choice("7"), None);
        assert_eq!(dadu_parse_choice("0"), None);
        assert_eq!(dadu_num(0.0), 1);
        assert_eq!(dadu_num(0.999), 6);
    }

    #[test]
    fn dadu_html_result_json() {
        let g = played(dadu(1000, Some("100"), Some("besar"), 5));
        assert!(g.html.contains(
            "var RESULT={\"num\":5,\"win\":true,\"mult\":2,\"payout\":200,\"balance\":1100,\"final\":\"rotateX(90deg) rotateY(0deg)\",\"resultText\":\"MENANG 200 koin — dadu 5 (2×)\"};"
        ));
        assert!(g.html.contains("<title>Dadu · Kasino</title>"));
    }

    // --- slot ---

    #[test]
    fn slot_three_sevens_pays_100x() {
        let g = played(slot(1000, Some("100"), ["7", "7", "7"], &mut || "🍒"));
        assert_eq!(g.mult, 100);
        assert_eq!(g.payout, 10_000);
        assert_eq!(g.new_balance, 10_900);
        assert_eq!(
            g.text,
            "🎰 *Slot* — 7 7 7\n\nMENANG 10.000 koin (100×)\nSaldo: 10.900 koin."
        );
        assert!(g.html.contains("3 × 7 (100×)"));
    }

    #[test]
    fn slot_three_of_a_kind_pays_symbol_table() {
        for (sym, pay) in [("🍒", 4), ("🍋", 5), ("🔔", 10), ("⭐", 20), ("💎", 40)] {
            let g = played(slot(1000, Some("100"), [sym, sym, sym], &mut || "🍒"));
            assert_eq!(g.mult, pay, "simbol {sym}");
            assert_eq!(g.payout, 100 * pay);
        }
    }

    #[test]
    fn slot_pair_first_two_pays_2x() {
        let g = played(slot(1000, Some("100"), ["🍒", "🍒", "🍋"], &mut || "🍒"));
        assert_eq!(g.mult, 2);
        assert_eq!(g.payout, 200);
        assert!(g.html.contains("2 simbol sama (2×)"));
    }

    #[test]
    fn slot_pair_last_two_pays_nothing() {
        // Quirk asli slot.js: hanya reel 1-2 yang dihitung pasangan.
        let g = played(slot(1000, Some("100"), ["🍋", "🍒", "🍒"], &mut || "🍒"));
        assert_eq!(g.mult, 0);
        assert_eq!(g.payout, 0);
        assert_eq!(g.new_balance, 900);
        assert_eq!(
            g.text,
            "🎰 *Slot* — 🍋 🍒 🍒\n\nBelum beruntung.\nSaldo: 900 koin."
        );
    }

    #[test]
    fn slot_invalid_bet_text() {
        let text = invalid_text(slot(1000, Some("abc"), ["🍒", "🍒", "🍒"], &mut || "🍒"));
        assert_eq!(
            text,
            "🎰 *Slot*\n\nTaruhan tidak dikenal. Contoh: `.slot 100`\nSaldo kamu: 1.000 koin.\n\nContoh: `.slot 100` (tanpa taruhan = 100 koin)"
        );
    }

    #[test]
    fn slot_symbol_weight_boundaries() {
        assert_eq!(slot_symbol(0.0), "🍒");
        assert_eq!(slot_symbol(0.24), "🍒");
        assert_eq!(slot_symbol(0.25), "🍋");
        assert_eq!(slot_symbol(0.49), "🍋");
        assert_eq!(slot_symbol(0.5), "🔔");
        assert_eq!(slot_symbol(0.7), "⭐");
        assert_eq!(slot_symbol(0.85), "💎");
        assert_eq!(slot_symbol(0.95), "7");
        assert_eq!(slot_symbol(0.999), "7");
    }

    // --- rolet ---

    #[test]
    fn rolet_merah_win_2x_and_text() {
        let g = played(rolet(1000, Some("100"), Some("merah"), 7));
        assert_eq!(g.mult, 2);
        assert_eq!(g.payout, 200);
        assert_eq!(g.new_balance, 1100);
        assert_eq!(
            g.text,
            "🎡 *Roulette* — bola berhenti di *7* (merah)\n\nMENANG 200 koin (2×)\nSaldo: 1.100 koin."
        );
    }

    #[test]
    fn rolet_zero_kills_outside_bets() {
        for choice in ["merah", "hitam", "genap", "ganjil", "rendah", "tinggi"] {
            let g = played(rolet(1000, Some("100"), Some(choice), 0));
            assert_eq!(g.payout, 0, "pilihan {choice} harus kalah di 0");
            assert!(g.text.contains("(hijau)"));
        }
        // Tapi angka 0 tepat tetap dibayar 36×.
        let g = played(rolet(1000, Some("100"), Some("0"), 0));
        assert_eq!(g.mult, 36);
        assert_eq!(g.payout, 3600);
    }

    #[test]
    fn rolet_angka_exact_pays_36x() {
        let g = played(rolet(1000, Some("100"), Some("17"), 17));
        assert_eq!(g.mult, 36);
        assert_eq!(g.payout, 3600);
        assert_eq!(g.new_balance, 4500);
    }

    #[test]
    fn rolet_outside_bets() {
        assert_eq!(played(rolet(1000, Some("100"), Some("genap"), 18)).mult, 2);
        assert_eq!(played(rolet(1000, Some("100"), Some("ganjil"), 18)).mult, 0);
        assert_eq!(played(rolet(1000, Some("100"), Some("1-18"), 18)).mult, 2);
        assert_eq!(played(rolet(1000, Some("100"), Some("19-36"), 18)).mult, 0);
        assert_eq!(played(rolet(1000, Some("100"), Some("hitam"), 2)).mult, 2);
        // Default tanpa pilihan = Merah.
        assert_eq!(played(rolet(1000, None, None, 1)).mult, 2);
        assert_eq!(rolet_color(0), "hijau");
        assert_eq!(rolet_color(1), "merah");
        assert_eq!(rolet_color(2), "hitam");
        assert_eq!(rolet_num(0.0), 0);
        assert_eq!(rolet_num(0.999), 36);
    }

    #[test]
    fn rolet_invalid_choice_text() {
        let text = invalid_text(rolet(1000, Some("100"), Some("ungu"), 3));
        assert_eq!(
            text,
            "🎡 *Roulette*\n\nPilihan tidak dikenal.\nSaldo kamu: 1.000 koin.\n\nContoh:\n• `.rolet 100 merah` — merah/hitam 2×\n• `.rolet 100 genap` — genap/ganjil 2×\n• `.rolet 100 17` — angka tepat 36×\n(tanpa taruhan = 100 koin, tanpa pilihan = Merah)"
        );
    }

    #[test]
    fn rolet_html_contains_wheel_and_result() {
        let g = played(rolet(1000, Some("100"), Some("merah"), 0));
        assert!(g.html.contains("<svg viewBox=\"0 0 300 300\""));
        assert!(g
            .html
            .contains("\"resultText\":\"Bola berhenti di 0 (hijau) — taruhan Merah kalah.\""));
    }

    // --- kasino ---

    fn user(name: &str, coins: i64, last_claim_ms: i64) -> User {
        User {
            id: format!("{name}@s.whatsapp.net"),
            name: name.to_string(),
            coins,
            last_claim_ms,
            played: 0,
            won: 0,
            bet: 0,
        }
    }

    #[test]
    fn kasino_lobby_html_balance_claim_and_top() {
        let u = user("Musa", 1500, 0);
        let top = vec![user("A<b>", 3000, 0), user("B", 2000, 0)];
        let lobby = kasino_lobby(&u, &top, 1_700_000_000_000);
        assert_eq!(lobby.html_title, "Kasino · Claryn");
        assert_eq!(
            lobby.fallback_text,
            "🎰 Kasino tidak tersedia di perangkat ini. Coba klien WhatsApp terbaru."
        );
        assert!(lobby.html.contains("Saldo <b>1.500</b> koin"));
        // Belum pernah klaim: baris klaim tersedia.
        assert!(lobby.html.contains("Klaim harian tersedia — ketik .klaim"));
        // Nama leaderboard di-escape.
        assert!(lobby.html.contains("1. A&lt;b&gt;"));
        assert!(lobby.html.contains("data-game=\"slot\""));
    }

    #[test]
    fn kasino_lobby_claim_cooldown_line() {
        let now = 1_700_000_000_000;
        let u = user("Musa", 1500, now);
        let lobby = kasino_lobby(&u, &[], now);
        assert!(lobby
            .html
            .contains("Klaim harian tersedia dalam 24 jam 0 menit"));
        assert!(lobby.html.contains("Belum ada pemain."));
    }

    // --- rps ---

    #[test]
    fn rps_list_text_and_rows() {
        match rps_reply("") {
            RpsReply::List {
                title, text, rows, ..
            } => {
                assert_eq!(title, "📚 RPS KULIAH");
                assert!(text.contains("1. *Algoritma dan Pemrograman 3* (IT045203)"));
                assert!(text.contains("10. *Komputasi Big Data* (IT000203)"));
                assert_eq!(rows.len(), 10);
                assert_eq!(rows[0].id, ".rps 1");
                assert_eq!(rows[0].header, "📄 IT045203");
            }
            other => panic!("expected list, got {other:?}"),
        }
    }

    #[test]
    fn rps_cari_by_number_keyword_and_code() {
        assert_eq!(cari_rps("1").map(|x| x.kode), Some("IT045203"));
        assert_eq!(cari_rps("ap3").map(|x| x.n), Some(1));
        assert_eq!(cari_rps("strukdat").map(|x| x.n), Some(5));
        assert_eq!(cari_rps("struktur data").map(|x| x.n), Some(5));
        assert_eq!(cari_rps("IT045229").map(|x| x.n), Some(5));
        assert_eq!(cari_rps("sains").map(|x| x.n), Some(6));
        assert_eq!(cari_rps("ngawur"), None);
    }

    #[test]
    fn rps_parse_int_quirks() {
        // parseInt JS: "1abc" -> 1, "0x2" -> 2, nomor di luar daftar
        // tidak jatuh ke pencarian kata kunci.
        assert_eq!(cari_rps("1abc").map(|x| x.n), Some(1));
        assert_eq!(cari_rps("0x2").map(|x| x.n), Some(2));
        assert_eq!(cari_rps("11"), None);
        assert_eq!(cari_rps("0"), None);
    }

    #[test]
    fn rps_not_found_and_found_texts() {
        match rps_reply("ngawur") {
            RpsReply::NotFound { text } => assert_eq!(
                text,
                "⚠️ RPS \"ngawur\" nggak ketemu, kak.\n\nKetik *.rps* untuk lihat daftar 10 matkul semester 3, atau coba kata kunci lain (mis. *.rps ap3*, *.rps osk*, *.rps sains*)."
            ),
            other => panic!("expected not found, got {other:?}"),
        }
        match rps_reply("ap3") {
            RpsReply::Found { item, caption } => {
                assert_eq!(item.file, "RPS_Algoritma_dan_Pemrograman_3_IT045203.pdf");
                assert!(caption.contains("📚 *RPS — Algoritma dan Pemrograman 3*"));
                assert_eq!(
                    rps_missing_text(item),
                    "⚠️ File RPS *Algoritma dan Pemrograman 3* belum tersedia di bot, kak. Coba lagi nanti ya."
                );
            }
            other => panic!("expected found, got {other:?}"),
        }
    }
}
