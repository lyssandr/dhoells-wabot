// Dadu 3D (satu dadu). Hasil diputuskan di server, kubus di kartu berputar
// dan berhenti menampilkan sisi hasil. Saldo dipotong/ditambah sebelum kartu dikirim.
'use strict'
const bank = require('../utils/casinoBank')
const card = require('../utils/casinoCard')
const richHtml = require('../utils/richHtml')

// susunan sisi kubus (sisi berlawanan berjumlah 7)
const FACES = { front: 1, right: 3, back: 6, left: 4, top: 2, bottom: 5 }
const FINAL = {
  1: 'rotateX(0deg) rotateY(0deg)',
  2: 'rotateX(-90deg) rotateY(0deg)',
  3: 'rotateX(0deg) rotateY(-90deg)',
  4: 'rotateX(0deg) rotateY(90deg)',
  5: 'rotateX(90deg) rotateY(0deg)',
  6: 'rotateX(0deg) rotateY(180deg)'
}
const PIPS = {
  1: [4],
  2: [0, 8],
  3: [0, 4, 8],
  4: [0, 2, 6, 8],
  5: [0, 2, 4, 6, 8],
  6: [0, 2, 3, 5, 6, 8]
}

function faceHtml(n, transform) {
  let cells = ''
  for (let i = 0; i < 9; i++) cells += '<span class="pip' + (PIPS[n].includes(i) ? ' on' : '') + '"></span>'
  return '<div class="face" style="transform:' + transform + '"><div class="pips">' + cells + '</div></div>'
}

function cubeHtml() {
  const t = (d) => 'rotateY(' + d + 'deg) translateZ(42px)'
  return '<div class="scene"><div class="cube" id="cube">' +
    faceHtml(FACES.front, t(0)) +
    faceHtml(FACES.right, t(90)) +
    faceHtml(FACES.back, t(180)) +
    faceHtml(FACES.left, t(-90)) +
    faceHtml(FACES.top, 'rotateX(90deg) translateZ(42px)') +
    faceHtml(FACES.bottom, 'rotateX(-90deg) translateZ(42px)') +
    '</div></div>'
}

function parseChoice(raw) {
  const c = String(raw || '').toLowerCase().trim()
  if (c === 'besar' || c === 'big' || c === 'high') return { kind: 'besar', label: 'Besar (4–6)' }
  if (c === 'kecil' || c === 'small' || c === 'low') return { kind: 'kecil', label: 'Kecil (1–3)' }
  const n = Number(c)
  if (Number.isInteger(n) && n >= 1 && n <= 6) return { kind: 'angka', num: n, label: 'Angka ' + n }
  return null
}

function wins(choice, n) {
  if (choice.kind === 'angka') return n === choice.num
  if (choice.kind === 'besar') return n >= 4
  if (choice.kind === 'kecil') return n <= 3
  return false
}

function buildHtml({ bet, choice, num, mult, payout, balance }) {
  const win = mult > 0
  const resultText = win
    ? 'MENANG ' + bank.fmt(payout) + ' koin — dadu ' + num + ' (' + mult + '×)'
    : 'Dadu ' + num + ' — taruhan ' + choice.label + ' kalah.'
  const result = { num, win, mult, payout, balance, final: FINAL[num], resultText }
  const body =
    '<div class="eyebrow">Kasino · Dadu</div>\n' +
    '<div class="logo">Da<em>du</em></div>\n' +
    '<div class="bal">Taruhan <b>' + bank.fmt(bet) + '</b> koin · ' + choice.label + ' · Saldo <b>' + bank.fmt(balance) + '</b></div>\n' +
    '<div class="table">' + cubeHtml() + '</div>\n' +
    '<div id="msg">Dadu dilempar…</div>\n' +
    '<div class="help">Besar (4–6) / kecil (1–3) = 2× · angka tepat = 6×</div>'
  const script =
    'var RESULT=' + JSON.stringify(result) + ';\n' +
    'var c=document.getElementById("cube");\n' +
    'var a=c.animate([{transform:"rotateX(0deg) rotateY(0deg) translateY(0)"},{transform:"rotateX(540deg) rotateY(720deg) translateY(-26px)",offset:.6},{transform:RESULT.final+" translateY(0)"}],{duration:1700,easing:"cubic-bezier(.15,.7,.2,1)",fill:"forwards"});\n' +
    'a.finished.then(function(){var m=document.getElementById("msg");m.innerHTML=RESULT.win?"<span class=\\"win\\">"+RESULT.resultText+"</span>":"<span class=\\"lose\\">"+RESULT.resultText+"</span>";if(RESULT.win)document.getElementById("game").classList.add("win")});\n' +
    'if(typeof window!=="undefined")window.__dadu={result:RESULT};'
  const extraCss = '<style>.scene{width:84px;height:84px;margin:6px auto;perspective:520px}.cube{position:relative;width:84px;height:84px;transform-style:preserve-3d;will-change:transform}.face{position:absolute;inset:0;background:linear-gradient(145deg,#f8fafc,#cbd5e1);border-radius:14px;box-shadow:inset 0 0 0 1px rgba(0,0,0,.18);display:flex;align-items:center;justify-content:center}.pips{display:grid;grid-template-columns:repeat(3,14px);grid-template-rows:repeat(3,14px);gap:4px}.pip{width:14px;height:14px;border-radius:50%}.pip.on{background:#1c1917;box-shadow:inset 0 2px 3px rgba(0,0,0,.5)}.game.win{box-shadow:0 24px 54px rgba(0,0,0,.65),0 0 0 1px rgba(251,191,36,.55),0 0 42px rgba(251,191,36,.25)}</style>'
  return card.shell({ title: 'Dadu · Kasino', body: extraCss + body, script })
}

module.exports = {
  name: 'dadu',
  aliases: ['dice'],
  description: 'Dadu 3D. Contoh: .dadu 100 besar · .dadu 100 5',
  execute: async ({ sock, from, m, sender, senderName, args }) => {
    const db = bank.load()
    const u = bank.getUser(db, sender, senderName)
    const betRes = bank.parseBet(args && args[0] ? args[0] : '100', u.coins)
    const choice = args && args[1] ? parseChoice(args[1]) : { kind: 'besar', label: 'Besar (4–6)' }
    if (!betRes.ok || !choice) {
      await sock.sendMessage(from, {
        text: `🎲 *Dadu*\n\n${!betRes.ok ? betRes.error : 'Pilihan tidak dikenal.'}\nSaldo kamu: ${bank.fmt(u.coins)} koin.\n\nContoh:\n• \`.dadu 100 besar\` — besar (4–6) 2×\n• \`.dadu 100 kecil\` — kecil (1–3) 2×\n• \`.dadu 100 5\` — angka tepat 6×\n(tanpa taruhan = 100 koin, tanpa pilihan = Besar)`
      }, { quoted: m })
      return
    }
    const bet = betRes.bet
    u.coins -= bet
    u.bet += bet
    u.played++
    const num = 1 + Math.floor(Math.random() * 6)
    const mult = wins(choice, num) ? (choice.kind === 'angka' ? 6 : 2) : 0
    const payout = bet * mult
    u.coins += payout
    if (payout > 0) u.won += payout
    bank.save(db)
    const html = buildHtml({ bet, choice, num, mult, payout, balance: u.coins })
    const ok = await richHtml.sendHtml(sock, from, html, 'Dadu · Kasino')
    if (!ok) {
      await sock.sendMessage(from, {
        text: `🎲 *Dadu* — hasil *${num}*\n\n` +
          (mult > 0 ? `MENANG ${bank.fmt(payout)} koin (${mult}×)` : 'Kalah.') +
          `\nSaldo: ${bank.fmt(u.coins)} koin.`
      }, { quoted: m })
    }
  }
}

module.exports._buildHtml = buildHtml
module.exports._parseChoice = parseChoice
