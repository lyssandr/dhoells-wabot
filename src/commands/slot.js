// Slot 3 reel. Hasil diputuskan di server, saldo dipotong/ditambah sebelum
// kartu dikirim — kartu hanya menganimasikan reel sampai ke hasil itu.
'use strict'
const bank = require('../utils/casinoBank')
const card = require('../utils/casinoCard')
const richHtml = require('../utils/richHtml')

const SYMBOLS = [
  { s: '🍒', w: 5, pay: 4 },
  { s: '🍋', w: 5, pay: 5 },
  { s: '🔔', w: 4, pay: 10 },
  { s: '⭐', w: 3, pay: 20 },
  { s: '💎', w: 2, pay: 40 },
  { s: '7', w: 1, pay: 100 }
]
const TOTAL_W = SYMBOLS.reduce((a, x) => a + x.w, 0)

function spinSymbol() {
  let r = Math.random() * TOTAL_W
  for (const x of SYMBOLS) { r -= x.w; if (r < 0) return x.s }
  return '🍒'
}

function payFor(s) {
  const x = SYMBOLS.find(y => y.s === s)
  return x ? x.pay : 0
}

function cell(sym) {
  if (sym === '7') return '<div class="cell seven">7</div>'
  return '<div class="cell">' + sym + '</div>'
}

function reelStrip(resultSym) {
  const items = []
  for (let i = 0; i < 19; i++) items.push(spinSymbol())
  items.push(resultSym)
  return items.map(cell).join('')
}

function buildHtml({ bet, reels, mult, payout, balance }) {
  const win = mult > 0
  const resultText = win
    ? (reels[0] === reels[1] && reels[1] === reels[2]
      ? 'MENANG ' + bank.fmt(payout) + ' koin — 3 × ' + reels[0] + ' (' + mult + '×)'
      : 'MENANG ' + bank.fmt(payout) + ' koin — 2 simbol sama (2×)')
    : 'Belum beruntung — coba lagi.'
  const result = { reels, win, mult, payout, balance, resultText }
  const body =
    '<div class="eyebrow">Kasino · Slot</div>\n' +
    '<div class="logo">Slot <em>Machine</em></div>\n' +
    '<div class="bal">Taruhan <b>' + bank.fmt(bet) + '</b> koin · Saldo <b>' + bank.fmt(balance) + '</b></div>\n' +
    '<div class="table"><div class="reels">' +
    reels.map((r, i) => '<div class="reel"><div class="strip" id="strip' + i + '">' + reelStrip(r) + '</div></div>').join('') +
    '</div></div>\n' +
    '<div id="msg">Memutar…</div>\n' +
    '<div class="help">3 × 7 = 100× · 💎 40× · ⭐ 20× · 🔔 10× · 🍋 5× · 🍒 4× · 2 sama = 2×</div>'
  const script =
    'var RESULT=' + JSON.stringify(result) + ';\n' +
    'function spinReel(i){var el=document.getElementById("strip"+i);var a=el.animate([{transform:"translateY(0)"},{transform:"translateY(-1596px)"}],{duration:950+i*450,easing:"cubic-bezier(.12,.75,.2,1)",fill:"forwards"});return a.finished}\n' +
    'Promise.all([spinReel(0),spinReel(1),spinReel(2)]).then(function(){var m=document.getElementById("msg");m.innerHTML=RESULT.win?"<span class=\\"win\\">"+RESULT.resultText+"</span>":"<span class=\\"lose\\">"+RESULT.resultText+"</span>";if(RESULT.win)document.getElementById("game").classList.add("win")});\n' +
    'if(typeof window!=="undefined")window.__slot={result:RESULT};'
  const extraCss = '<style>.reels{display:flex;gap:10px;justify-content:center}.reel{width:84px;height:84px;overflow:hidden;border-radius:14px;background:#0c0a09;border:1px solid rgba(255,255,255,.12);box-shadow:inset 0 4px 14px rgba(0,0,0,.7)}.strip{will-change:transform}.cell{height:84px;display:flex;align-items:center;justify-content:center;font-size:46px;line-height:1}.cell.seven{font-family:Georgia,serif;font-weight:700;color:#fbbf24;font-size:52px}.game.win{box-shadow:0 24px 54px rgba(0,0,0,.65),0 0 0 1px rgba(251,191,36,.55),0 0 42px rgba(251,191,36,.25)}</style>'
  return card.shell({ title: 'Slot · Kasino', body: extraCss + body, script })
}

module.exports = {
  name: 'slot',
  aliases: ['slots'],
  description: 'Slot 3 reel. Contoh: .slot 100',
  execute: async ({ sock, from, m, sender, senderName, args }) => {
    const db = bank.load()
    const u = bank.getUser(db, sender, senderName)
    const betRes = bank.parseBet(args && args[0] ? args[0] : '100', u.coins)
    if (!betRes.ok) {
      await sock.sendMessage(from, { text: `🎰 *Slot*\n\n${betRes.error}\nSaldo kamu: ${bank.fmt(u.coins)} koin.\n\nContoh: \`.slot 100\` (tanpa taruhan = 100 koin)` }, { quoted: m })
      return
    }
    const bet = betRes.bet
    u.coins -= bet
    u.bet += bet
    u.played++
    const reels = [spinSymbol(), spinSymbol(), spinSymbol()]
    let mult = 0
    if (reels[0] === reels[1] && reels[1] === reels[2]) mult = payFor(reels[0])
    else if (reels[0] === reels[1]) mult = 2
    const payout = bet * mult
    u.coins += payout
    if (payout > 0) u.won += payout
    bank.save(db)
    const html = buildHtml({ bet, reels, mult, payout, balance: u.coins })
    const ok = await richHtml.sendHtml(sock, from, html, 'Slot · Kasino')
    if (!ok) {
      await sock.sendMessage(from, {
        text: `🎰 *Slot* — ${reels.join(' ')}\n\n` +
          (mult > 0 ? `MENANG ${bank.fmt(payout)} koin (${mult}×)` : 'Belum beruntung.') +
          `\nSaldo: ${bank.fmt(u.coins)} koin.`
      }, { quoted: m })
    }
  }
}

module.exports._buildHtml = buildHtml
module.exports._spinSymbol = spinSymbol
