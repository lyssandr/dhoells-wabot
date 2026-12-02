// Bank koin virtual kasino BOTWATSAP.
// Koin disimpan per pengguna di src/database/casino.json (bukan uang asli,
// hanya untuk hiburan). Saldo dipotong/ditambah di sisi server SEBELUM kartu
// hasil dikirim, jadi kartu rich yang dibuka ulang tidak bisa di-replay
// untuk menang dua kali.
'use strict'
const fs = require('fs')
const path = require('path')

const DB_PATH = path.join(__dirname, '..', 'database', 'casino.json')
const START_COINS = 1000
const CLAIM_AMOUNT = 1000
const CLAIM_COOLDOWN_MS = 24 * 3600 * 1000
const CLAIM_BROKE_COOLDOWN_MS = 3600 * 1000 // saldo < 100: klaim bisa tiap jam
const MIN_BET = 10
const MAX_BET = 5000

function load() {
  try {
    const db = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'))
    if (!db.users) db.users = {}
    return db
  } catch { return { users: {} } }
}

function save(db) {
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true })
  fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2))
}

// ambil (atau buatkan) akun koin seorang pengguna; name disimpan untuk leaderboard
function getUser(db, id, name) {
  if (!db.users[id]) {
    db.users[id] = { coins: START_COINS, name: name || id, lastClaim: 0, played: 0, won: 0, bet: 0 }
  } else if (name && db.users[id].name !== name) {
    db.users[id].name = name
  }
  return db.users[id]
}

function fmt(n) {
  return Number(n).toLocaleString('id-ID')
}

// validasi taruhan dari argumen teks
function parseBet(arg, balance) {
  const bet = Number(String(arg || '').replace(/[.,]/g, ''))
  if (!arg || isNaN(bet)) return { ok: false, error: 'Taruhan tidak dikenal. Contoh: `.slot 100`' }
  if (bet < MIN_BET) return { ok: false, error: `Taruhan minimal ${fmt(MIN_BET)} koin.` }
  if (bet > MAX_BET) return { ok: false, error: `Taruhan maksimal ${fmt(MAX_BET)} koin.` }
  if (bet > balance) return { ok: false, error: `Saldo tidak cukup. Saldo kamu ${fmt(balance)} koin.` }
  return { ok: true, bet }
}

// klaim harian: +1000 koin, cooldown 24 jam (1 jam kalau saldo < 100)
function claim(db, u) {
  const now = Date.now()
  const cd = u.coins < 100 ? CLAIM_BROKE_COOLDOWN_MS : CLAIM_COOLDOWN_MS
  const wait = cd - (now - (u.lastClaim || 0))
  if (wait > 0) return { ok: false, waitMs: wait }
  u.coins += CLAIM_AMOUNT
  u.lastClaim = now
  return { ok: true, amount: CLAIM_AMOUNT }
}

function top(db, n = 5) {
  return Object.entries(db.users)
    .map(([id, u]) => ({ id, name: u.name || id, coins: u.coins, played: u.played || 0 }))
    .sort((a, b) => b.coins - a.coins)
    .slice(0, n)
}

function waitText(ms) {
  const h = Math.floor(ms / 3600000)
  const m = Math.ceil((ms % 3600000) / 60000)
  if (h <= 0) return `${m} menit`
  return `${h} jam ${m} menit`
}

module.exports = { load, save, getUser, fmt, parseBet, claim, top, waitText, START_COINS, CLAIM_AMOUNT, MIN_BET, MAX_BET }
