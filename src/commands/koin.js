// Cek saldo koin kasino (teks, cepat).
'use strict'
const bank = require('../utils/casinoBank')

module.exports = {
  name: 'koin',
  aliases: ['saldo', 'balance'],
  description: 'Cek saldo koin kasino kamu.',
  execute: async ({ sock, from, m, sender, senderName }) => {
    const db = bank.load()
    const u = bank.getUser(db, sender, senderName)
    bank.save(db)
    const now = Date.now()
    const cd = u.coins < 100 ? 3600 * 1000 : 24 * 3600 * 1000
    const wait = cd - (now - (u.lastClaim || 0))
    const claimLine = wait > 0 ? `Klaim harian: tersedia dalam ${bank.waitText(wait)}` : 'Klaim harian: tersedia — ketik .klaim'
    await sock.sendMessage(from, {
      text: `🪙 *Saldo Koin*\n\n` +
        `Saldo: *${bank.fmt(u.coins)}* koin\n` +
        `Total main: ${u.played || 0} game · total taruhan: ${bank.fmt(u.bet || 0)} · total menang: ${bank.fmt(u.won || 0)}\n\n` +
        `${claimLine}\n` +
        `Main di kasino: ketik .kasino`
    }, { quoted: m })
  }
}
