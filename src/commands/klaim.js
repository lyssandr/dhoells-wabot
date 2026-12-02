// Klaim harian kasino: +1.000 koin, cooldown 24 jam (1 jam kalau saldo < 100).
'use strict'
const bank = require('../utils/casinoBank')

module.exports = {
  name: 'klaim',
  aliases: ['claim', 'daily'],
  description: 'Klaim 1.000 koin harian kasino.',
  execute: async ({ sock, from, m, sender, senderName }) => {
    const db = bank.load()
    const u = bank.getUser(db, sender, senderName)
    const res = bank.claim(db, u)
    bank.save(db)
    if (!res.ok) {
      await sock.sendMessage(from, {
        text: `⏳ Klaim harian sudah diambil.\n\nCoba lagi dalam *${bank.waitText(res.waitMs)}*.\nSaldo kamu sekarang: *${bank.fmt(u.coins)}* koin.`
      }, { quoted: m })
      return
    }
    await sock.sendMessage(from, {
      text: `🎁 *Klaim Harian Berhasil!*\n\n+${bank.fmt(res.amount)} koin masuk.\nSaldo kamu sekarang: *${bank.fmt(u.coins)}* koin.\n\nKlaim berikutnya besok. Selamat main di kasino — ketik .kasino`
    }, { quoted: m })
  }
}
