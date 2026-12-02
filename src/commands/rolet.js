// Roulette Eropa (0-36). Hasil diputuskan di server, roda di kartu berputar
// dan berhenti tepat di angka hasil. Saldo dipotong/ditambah sebelum kartu dikirim.
'use strict'
const bank = require('../utils/casinoBank')
const card = require('../utils/casinoCard')
const richHtml = require('../utils/richHtml')

const ORDER = [0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33, 1, 20, 14, 31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26]
const RED = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36])
const SEG = 360 / 37

function colorOf(n) {
  if (n === 0) return 'hijau'
  return RED.has(n) ? 'merah' : 'hitam'
}

function parseChoice(raw) {
  const c = String(raw || '').toLowerCase().trim()
  if (c === 'merah' || c === 'red') return { kind: 'merah', label: 'Merah' }
  if (c === 'hitam' || c === 'black') return { kind: 'hitam', label: 'Hitam' }
  if (c === 'genap' || c === 'even') return { kind: 'genap', label: 'Genap' }
  if (c === 'ganjil' || c === 'odd') return { kind: 'ganjil', label: 'Ganjil' }
  if (c === 'rendah' || c === 'low' || c === '1-18') return { kind: 'rendah', label: '1–18' }
  if (c === 'tinggi' || c === 'high' || c === '19-36') return { kind: 'tinggi', label: '19–36' }
  const n = Number(c)
  if (Number.isInteger(n) && n >= 0 && n <= 36) return { kind: 'angka', num: n, label: 'Angka ' + n }
  return null
}

function wins(choice, n) {
  if (choice.kind === 'angka') return n === choice.num
  if (n === 0) return false
  if (choice.kind === 'merah') return RED.has(n)
  if (choice.kind === 'hitam') return !RED.has(n)
  if (choice.kind === 'genap') return n % 2 === 0
  if (choice.kind === 'ganjil') return n % 2 === 1
  if (choice.kind === 'rendah') return n >= 1 && n <= 18
  if (choice.kind === 'tinggi') return n >= 19 && n <= 36
  return false
}

function wheelSvg(size = 300) {
  const cx = size / 2, cy = size / 2, r = size / 2 - 3
  const rad = (d) => (d * Math.PI) / 180
  let parts = ''
  for (let i = 0; i < 37; i++) {
    const n = ORDER[i]
    const a0 = i * SEG, a1 = (i + 1) * SEG
    const x0 = cx + r * Math.sin(rad(a0)), y0 = cy - r * Math.cos(rad(a0))
    const x1 = cx + r * Math.sin(rad(a1)), y1 = cy - r * Math.cos(rad(a1))
    const fill = n === 0 ? '#166534' : RED.has(n) ? '#b91c1c' : '#292524'
    parts += '<path d="M' + cx + ' ' + cy + ' L' + x0.toFixed(1) + ' ' + y0.toFixed(1) + ' A' + r + ' ' + r + ' 0 0 1 ' + x1.toFixed(1) + ' ' + y1.toFixed(1) + ' Z" fill="' + fill + '" stroke="#0c0a09" stroke-width="1"/>'
    const mid = (i + 0.5) * SEG
    const tx = cx + r * 0.74 * Math.sin(rad(mid)), ty = cy - r * 0.74 * Math.cos(rad(mid))
    parts += '<text x="' + tx.toFixed(1) + '" y="' + ty.toFixed(1) + '" fill="#fafaf9" font-size="11" font-weight="700" text-anchor="middle" dominant-baseline="middle" transform="rotate(' + mid.toFixed(1) + ' ' + tx.toFixed(1) + ' ' + ty.toFixed(1) + ')">' + n + '</text>'
  }
  parts += '<circle cx="' + cx + '" cy="' + cy + '" r="34" fill="#1c1917" stroke="#c9a227" stroke-width="2"/>'
  parts += '<text x="' + cx + '" y="' + (cy + 4) + '" fill="#fbbf24" font-size="15" font-weight="700" text-anchor="middle">✦</text>'
  return '<svg viewBox="0 0 ' + size + ' ' + size + '" width="' + size + '" height="' + size + '">' + parts + '</svg>'
}

function buildHtml({ bet, choice, num, mult, payout, balance }) {
  const win = mult > 0
  const idx = ORDER.indexOf(num)
  const mid = (idx + 0.5) * SEG
  const targetDeg = 5 * 360 + (360 - mid)
  const color = colorOf(num)
  const resultText = win
    ? 'MENANG ' + bank.fmt(payout) + ' koin — bola berhenti di ' + num + ' (' + color + ', ' + mult + '×)'
    : 'Bola berhenti di ' + num + ' (' + color + ') — taruhan ' + choice.label + ' kalah.'
  const result = { num, win, mult, payout, balance, targetDeg, resultText }
  const body =
    '<div class="eyebrow">Kasino · Roulette</div>\n' +
    '<div class="logo">Rou<em>lette</em></div>\n' +
    '<div class="bal">Taruhan <b>' + bank.fmt(bet) + '</b> koin · ' + choice.label + ' · Saldo <b>' + bank.fmt(balance) + '</b></div>\n' +
    '<div class="table"><div class="wheelwrap"><div class="pointer"></div><div class="wheel" id="wheel">' + wheelSvg() + '</div></div></div>\n' +
    '<div id="msg">Roda berputar…</div>\n' +
    '<div class="help">Merah / hitam / genap / ganjil / 1–18 / 19–36 = 2× · angka tepat = 36×</div>'
  const script =
    'var RESULT=' + JSON.stringify(result) + ';\n' +
    'var w=document.getElementById("wheel");\n' +
    'var a=w.animate([{transform:"rotate(0deg)"},{transform:"rotate("+RESULT.targetDeg+"deg)"}],{duration:3800,easing:"cubic-bezier(.1,.7,.1,1)",fill:"forwards"});\n' +
    'a.finished.then(function(){var m=document.getElementById("msg");m.innerHTML=RESULT.win?"<span class=\\"win\\">"+RESULT.resultText+"</span>":"<span class=\\"lose\\">"+RESULT.resultText+"</span>";if(RESULT.win)document.getElementById("game").classList.add("win")});\n' +
    'if(typeof window!=="undefined")window.__rolet={result:RESULT};'
  const extraCss = '<style>.wheelwrap{position:relative;width:300px;margin:0 auto}.wheel{width:300px;height:300px;border-radius:50%;box-shadow:0 14px 34px rgba(0,0,0,.7),0 0 0 4px #44403c;will-change:transform}.pointer{position:absolute;top:-4px;left:50%;transform:translateX(-50%);z-index:5;width:0;height:0;border-left:9px solid transparent;border-right:9px solid transparent;border-top:16px solid #fbbf24;filter:drop-shadow(0 2px 3px rgba(0,0,0,.6))}.game.win{box-shadow:0 24px 54px rgba(0,0,0,.65),0 0 0 1px rgba(251,191,36,.55),0 0 42px rgba(251,191,36,.25)}</style>'
  return card.shell({ title: 'Roulette · Kasino', body: extraCss + body, script })
}

module.exports = {
  name: 'rolet',
  aliases: ['roulette', 'roleta'],
  description: 'Roulette. Contoh: .rolet 100 merah · .rolet 100 17',
  execute: async ({ sock, from, m, sender, senderName, args }) => {
    const db = bank.load()
    const u = bank.getUser(db, sender, senderName)
    const betRes = bank.parseBet(args && args[0] ? args[0] : '100', u.coins)
    const choice = args && args[1] ? parseChoice(args[1]) : { kind: 'merah', label: 'Merah' }
    if (!betRes.ok || !choice) {
      await sock.sendMessage(from, {
        text: `🎡 *Roulette*\n\n${!betRes.ok ? betRes.error : 'Pilihan tidak dikenal.'}\nSaldo kamu: ${bank.fmt(u.coins)} koin.\n\nContoh:\n• \`.rolet 100 merah\` — merah/hitam 2×\n• \`.rolet 100 genap\` — genap/ganjil 2×\n• \`.rolet 100 17\` — angka tepat 36×\n(tanpa taruhan = 100 koin, tanpa pilihan = Merah)`
      }, { quoted: m })
      return
    }
    const bet = betRes.bet
    u.coins -= bet
    u.bet += bet
    u.played++
    const num = Math.floor(Math.random() * 37)
    const mult = wins(choice, num) ? (choice.kind === 'angka' ? 36 : 2) : 0
    const payout = bet * mult
    u.coins += payout
    if (payout > 0) u.won += payout
    bank.save(db)
    const html = buildHtml({ bet, choice, num, mult, payout, balance: u.coins })
    const ok = await richHtml.sendHtml(sock, from, html, 'Roulette · Kasino')
    if (!ok) {
      await sock.sendMessage(from, {
        text: `🎡 *Roulette* — bola berhenti di *${num}* (${colorOf(num)})\n\n` +
          (mult > 0 ? `MENANG ${bank.fmt(payout)} koin (${mult}×)` : 'Kalah.') +
          `\nSaldo: ${bank.fmt(u.coins)} koin.`
      }, { quoted: m })
    }
  }
}

module.exports._buildHtml = buildHtml
module.exports._wheelSvg = wheelSvg
module.exports._parseChoice = parseChoice
