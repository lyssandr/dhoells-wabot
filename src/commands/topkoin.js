// Leaderboard 5 pemain terkaya di kasino.
'use strict'
const bank = require('../utils/casinoBank')

module.exports = {
  name: 'topkoin',
  aliases: ['top', 'leaderboard'],
  description: 'Leaderboard 5 pemain terkaya di kasino.',
  execute: async ({ sock, from, m }) => {
    const db = bank.load()
    const list = bank.top(db, 5)
    if (!list.length) {
      await sock.sendMessage(from, { text: '🏆 Belum ada pemain kasino. Jadilah yang pertama — ketik .kasino' }, { quoted: m })
      return
    }
    const medals = ['🥇', '🥈', '🥉', '4.', '5.']
    const lines = list.map((t, i) => `${medals[i]} ${t.name} — *${bank.fmt(t.coins)}* koin (${t.played} game)`).join('\n')
    await sock.sendMessage(from, {
      text: `🏆 *Pemain Terkaya — Kasino*\n\n${lines}\n\nCek saldomu: .koin · main: .kasino`
    }, { quoted: m })
  }
}
