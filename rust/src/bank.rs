//! Porting `src/utils/casinoBank.js` ke Rust.
//!
//! Semantik sama persis dengan versi JavaScript: saldo awal 1.000 koin,
//! klaim harian +1.000 dengan cooldown 24 jam (1 jam kalau saldo di bawah
//! 100), taruhan 10 sampai 5.000. Bedanya cuma penyimpanan: versi JS
//! menulis ulang satu file JSON tiap perubahan, versi ini SQLite (WAL)
//! supaya aman dari tulis bersamaan dan tidak korup kalau proses mati
//! di tengah jalan.

use anyhow::Result;
use rusqlite::{params, Connection, OptionalExtension};
use std::path::Path;
use std::sync::Mutex;

pub const START_COINS: i64 = 1000;
pub const CLAIM_AMOUNT: i64 = 1000;
pub const CLAIM_COOLDOWN_MS: i64 = 24 * 3600 * 1000;
pub const CLAIM_BROKE_COOLDOWN_MS: i64 = 3600 * 1000;
pub const MIN_BET: i64 = 10;
pub const MAX_BET: i64 = 5000;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct User {
    pub id: String,
    pub name: String,
    pub coins: i64,
    pub last_claim_ms: i64,
    pub played: i64,
    pub won: i64,
    pub bet: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ClaimOutcome {
    Ok { amount: i64 },
    Cooldown { wait_ms: i64 },
}

pub struct Bank {
    conn: Mutex<Connection>,
}

impl Bank {
    pub fn open(path: &Path) -> Result<Self> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let conn = Connection::open(path)?;
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS casino_users (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                coins INTEGER NOT NULL,
                last_claim_ms INTEGER NOT NULL DEFAULT 0,
                played INTEGER NOT NULL DEFAULT 0,
                won INTEGER NOT NULL DEFAULT 0,
                bet INTEGER NOT NULL DEFAULT 0
            );",
        )?;
        Ok(Self {
            conn: Mutex::new(conn),
        })
    }

    /// Ambil (atau buatkan) akun koin seorang pengguna, sama seperti
    /// `getUser` di casinoBank.js: pengguna baru dapat 1.000 koin, nama
    /// tampilan diperbarui kalau berubah.
    pub fn get_user(&self, id: &str, name: Option<&str>) -> Result<User> {
        let conn = self.conn.lock().expect("bank mutex poisoned");
        let existing = conn
            .query_row(
                "SELECT id, name, coins, last_claim_ms, played, won, bet
                 FROM casino_users WHERE id = ?1",
                params![id],
                row_to_user,
            )
            .optional()?;
        match existing {
            None => {
                let user = User {
                    id: id.to_string(),
                    name: name.unwrap_or(id).to_string(),
                    coins: START_COINS,
                    last_claim_ms: 0,
                    played: 0,
                    won: 0,
                    bet: 0,
                };
                conn.execute(
                    "INSERT INTO casino_users (id, name, coins, last_claim_ms, played, won, bet)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                    params![
                        user.id,
                        user.name,
                        user.coins,
                        user.last_claim_ms,
                        user.played,
                        user.won,
                        user.bet
                    ],
                )?;
                Ok(user)
            }
            Some(mut user) => {
                if let Some(name) = name {
                    if user.name != name {
                        conn.execute(
                            "UPDATE casino_users SET name = ?1 WHERE id = ?2",
                            params![name, id],
                        )?;
                        user.name = name.to_string();
                    }
                }
                Ok(user)
            }
        }
    }

    /// Klaim harian, sama seperti `claim` di casinoBank.js.
    /// `now_ms` diteruskan dari pemanggil supaya bisa dites.
    pub fn claim(&self, user: &mut User, now_ms: i64) -> Result<ClaimOutcome> {
        let cooldown = if user.coins < 100 {
            CLAIM_BROKE_COOLDOWN_MS
        } else {
            CLAIM_COOLDOWN_MS
        };
        let wait = cooldown - (now_ms - user.last_claim_ms);
        if wait > 0 {
            return Ok(ClaimOutcome::Cooldown { wait_ms: wait });
        }
        user.coins += CLAIM_AMOUNT;
        user.last_claim_ms = now_ms;
        let conn = self.conn.lock().expect("bank mutex poisoned");
        conn.execute(
            "UPDATE casino_users SET coins = ?1, last_claim_ms = ?2 WHERE id = ?3",
            params![user.coins, user.last_claim_ms, user.id],
        )?;
        Ok(ClaimOutcome::Ok {
            amount: CLAIM_AMOUNT,
        })
    }

    /// Terapkan hasil satu game kasino secara atomik, urutan sama seperti
    /// JS: saldo diubah sebelum kartu hasil dikirim supaya kartu yang
    /// dibuka ulang tidak bisa di-replay untuk menang dua kali.
    pub fn apply_game_result(&self, user: &mut User, bet: i64, payout: i64) -> Result<()> {
        user.coins += payout - bet;
        user.bet += bet;
        user.played += 1;
        if payout > 0 {
            user.won += payout;
        }
        let conn = self.conn.lock().expect("bank mutex poisoned");
        conn.execute(
            "UPDATE casino_users SET coins = ?1, played = ?2, won = ?3, bet = ?4 WHERE id = ?5",
            params![user.coins, user.played, user.won, user.bet, user.id],
        )?;
        Ok(())
    }

    /// Leaderboard pemain terkaya, sama seperti `top` di casinoBank.js.
    pub fn top(&self, limit: usize) -> Result<Vec<User>> {
        let conn = self.conn.lock().expect("bank mutex poisoned");
        let mut stmt = conn.prepare(
            "SELECT id, name, coins, last_claim_ms, played, won, bet
             FROM casino_users ORDER BY coins DESC LIMIT ?1",
        )?;
        let rows = stmt.query_map(params![limit as i64], row_to_user)?;
        let mut users = Vec::new();
        for row in rows {
            users.push(row?);
        }
        Ok(users)
    }
}

fn row_to_user(row: &rusqlite::Row<'_>) -> rusqlite::Result<User> {
    Ok(User {
        id: row.get(0)?,
        name: row.get(1)?,
        coins: row.get(2)?,
        last_claim_ms: row.get(3)?,
        played: row.get(4)?,
        won: row.get(5)?,
        bet: row.get(6)?,
    })
}

/// Format angka ala `toLocaleString('id-ID')`: pemisah ribuan titik.
pub fn fmt(n: i64) -> String {
    let sign = if n < 0 { "-" } else { "" };
    let digits = n.unsigned_abs().to_string();
    let mut out = String::new();
    for (i, ch) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i).is_multiple_of(3) {
            out.push('.');
        }
        out.push(ch);
    }
    format!("{sign}{out}")
}

/// Validasi taruhan dari argumen teks, sama seperti `parseBet` di
/// casinoBank.js. Ok(bet) kalau valid, Err(pesan) kalau tidak.
pub fn parse_bet(arg: Option<&str>, balance: i64) -> Result<i64, String> {
    let raw = arg.unwrap_or("");
    let cleaned: String = raw.chars().filter(|c| *c != '.' && *c != ',').collect();
    let bet: i64 = match cleaned.parse() {
        Ok(v) if !raw.is_empty() => v,
        _ => return Err("Taruhan tidak dikenal. Contoh: `.slot 100`".to_string()),
    };
    if bet < MIN_BET {
        return Err(format!("Taruhan minimal {} koin.", fmt(MIN_BET)));
    }
    if bet > MAX_BET {
        return Err(format!("Taruhan maksimal {} koin.", fmt(MAX_BET)));
    }
    if bet > balance {
        return Err(format!(
            "Saldo tidak cukup. Saldo kamu {} koin.",
            fmt(balance)
        ));
    }
    Ok(bet)
}

/// Teks sisa waktu cooldown, sama seperti `waitText` di casinoBank.js.
pub fn wait_text(ms: i64) -> String {
    let h = ms / 3_600_000;
    let m = (ms % 3_600_000 + 59_999) / 60_000;
    if h <= 0 {
        format!("{m} menit")
    } else {
        format!("{h} jam {m} menit")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_bank() -> (tempfile_path::TempPath, Bank) {
        let path = tempfile_path::TempPath::new("bank-test");
        let bank = Bank::open(path.as_path()).expect("open bank");
        (path, bank)
    }

    // Pengganti tempfile kecil supaya tes tidak butuh crate tambahan.
    mod tempfile_path {
        use std::path::{Path, PathBuf};
        pub struct TempPath(PathBuf);
        impl TempPath {
            pub fn new(tag: &str) -> Self {
                let mut p = std::env::temp_dir();
                p.push(format!(
                    "botwa-rust-poc-{tag}-{}-{}.db",
                    std::process::id(),
                    std::time::SystemTime::now()
                        .duration_since(std::time::UNIX_EPOCH)
                        .unwrap()
                        .as_nanos()
                ));
                Self(p)
            }
            pub fn as_path(&self) -> &Path {
                &self.0
            }
        }
        impl Drop for TempPath {
            fn drop(&mut self) {
                let _ = std::fs::remove_file(&self.0);
                let _ = std::fs::remove_file(self.0.with_extension("db-wal"));
                let _ = std::fs::remove_file(self.0.with_extension("db-shm"));
            }
        }
    }

    #[test]
    fn new_user_starts_with_1000_coins() {
        let (_p, bank) = temp_bank();
        let u = bank.get_user("62811@s.whatsapp.net", Some("Musa")).unwrap();
        assert_eq!(u.coins, START_COINS);
        assert_eq!(u.name, "Musa");
        assert_eq!(u.played, 0);
    }

    #[test]
    fn claim_adds_1000_then_cooldown_blocks() {
        let (_p, bank) = temp_bank();
        let mut u = bank.get_user("a@s.whatsapp.net", None).unwrap();
        let now = 1_700_000_000_000;
        assert_eq!(
            bank.claim(&mut u, now).unwrap(),
            ClaimOutcome::Ok { amount: 1000 }
        );
        assert_eq!(u.coins, 2000);
        // Klaim kedua di jam yang sama: ditolak, sisa tunggu di bawah 24 jam.
        match bank.claim(&mut u, now + 1000).unwrap() {
            ClaimOutcome::Cooldown { wait_ms } => {
                assert!(wait_ms > 23 * 3600 * 1000 && wait_ms <= CLAIM_COOLDOWN_MS);
            }
            other => panic!("expected cooldown, got {other:?}"),
        }
        // Setelah 24 jam: bisa lagi.
        assert_eq!(
            bank.claim(&mut u, now + CLAIM_COOLDOWN_MS).unwrap(),
            ClaimOutcome::Ok { amount: 1000 }
        );
        assert_eq!(u.coins, 3000);
    }

    #[test]
    fn broke_user_gets_one_hour_cooldown() {
        let (_p, bank) = temp_bank();
        let mut u = bank.get_user("b@s.whatsapp.net", None).unwrap();
        u.coins = 50;
        let now = 1_700_000_000_000;
        u.last_claim_ms = now;
        // 30 menit kemudian masih cooldown, 1 jam kemudian bisa.
        assert!(matches!(
            bank.claim(&mut u, now + 30 * 60 * 1000).unwrap(),
            ClaimOutcome::Cooldown { .. }
        ));
        assert_eq!(
            bank.claim(&mut u, now + CLAIM_BROKE_COOLDOWN_MS).unwrap(),
            ClaimOutcome::Ok { amount: 1000 }
        );
    }

    #[test]
    fn top_orders_by_coins_desc() {
        let (_p, bank) = temp_bank();
        let mut a = bank.get_user("a@s.whatsapp.net", Some("A")).unwrap();
        let _b = bank.get_user("b@s.whatsapp.net", Some("B")).unwrap();
        bank.claim(&mut a, 1_700_000_000_000).unwrap();
        let top = bank.top(5).unwrap();
        assert_eq!(top.len(), 2);
        assert_eq!(top[0].name, "A");
        assert_eq!(top[0].coins, 2000);
        assert_eq!(top[1].coins, 1000);
    }

    #[test]
    fn fmt_uses_dot_thousand_separator() {
        assert_eq!(fmt(0), "0");
        assert_eq!(fmt(100), "100");
        assert_eq!(fmt(1000), "1.000");
        assert_eq!(fmt(1_234_567), "1.234.567");
        assert_eq!(fmt(-5000), "-5.000");
    }

    #[test]
    fn wait_text_matches_js() {
        assert_eq!(wait_text(30 * 60 * 1000), "30 menit");
        assert_eq!(wait_text(90 * 60 * 1000), "1 jam 30 menit");
        assert_eq!(wait_text(24 * 3600 * 1000), "24 jam 0 menit");
    }
}
