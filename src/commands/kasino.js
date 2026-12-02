// Lobi kasino v2 (interaktif): koin emas berputar, slot demo gratis yang bisa
// diputar langsung di kartu, dan tiap baris game bisa diketuk untuk membuka
// aturan + hadiahnya. Game sungguhan tetap jalan lewat perintah (.slot dll),
// karena hanya server yang boleh mengubah saldo.
'use strict'
const bank = require('../utils/casinoBank')
const card = require('../utils/casinoCard')
const richHtml = require('../utils/richHtml')

const GAMES = [
  { id: 'slot', name: 'Slot', desc: '3 reel · hadiah sampai 100×', cmd: '.slot 100', detail: 'Tiga reel berputar dan berhenti satu per satu. 3 × 7 = 100× · 💎 40× · ⭐ 20× · 🔔 10× · 🍋 5× · 🍒 4× · 2 simbol sama = 2×. Tanpa taruhan = 100 koin.' },
  { id: 'rolet', name: 'Roulette', desc: 'merah/hitam 2× · angka 36×', cmd: '.rolet 100 merah', detail: 'Roda Eropa 0–36 berputar dan berhenti di satu angka. Merah / hitam / genap / ganjil / 1–18 / 19–36 = 2× · angka tepat = 36×. Tanpa pilihan = Merah.' },
  { id: 'dadu', name: 'Dadu', desc: 'besar/kecil 2× · angka tepat 6×', cmd: '.dadu 100 besar', detail: 'Satu dadu 3D dilempar. Besar (4–6) / kecil (1–3) = 2× · angka tepat = 6×. Tanpa pilihan = Besar.' }
]

function buildHtml(u, topList) {
  const now = Date.now()
  const cd = u.coins < 100 ? 3600 * 1000 : 24 * 3600 * 1000
  const wait = cd - (now - (u.lastClaim || 0))
  const claimLine = wait > 0
    ? 'Klaim harian tersedia dalam ' + bank.waitText(wait)
    : 'Klaim harian tersedia — ketik .klaim'
  const rows = GAMES.map(g =>
    '<div class="grow" data-game="' + g.id + '">' +
    '<div class="grow-head"><div><div class="grow-name">' + g.name + '</div><div class="grow-desc">' + g.desc + '</div></div><div class="grow-cmd">' + g.cmd + '</div><div class="chev">›</div></div>' +
    '<div class="grow-detail">' + g.detail + '</div></div>'
  ).join('')
  const topRows = topList.map((t, i) =>
    '<div style="display:flex;justify-content:space-between;padding:6px 0;font-size:12.5px"><span>' + (i + 1) + '. ' + escapeHtml(t.name) + '</span><b style="color:#fbbf24">' + bank.fmt(t.coins) + '</b></div>'
  ).join('') || '<div style="font-size:12px;color:#78716c">Belum ada pemain.</div>'
  const body =
    '<div class="eyebrow">Kasino · Claryn</div>\n' +
    '<div class="logo">Kasi<em>no</em></div>\n' +
    '<div class="bal"><span class="coin"></span> Saldo <b>' + bank.fmt(u.coins) + '</b> koin</div>\n' +
    '<div class="table">' +
    '<div class="demo"><div class="demo-label">Demo · putar gratis, tanpa koin</div>' +
    '<div class="dreels">' +
    '<div class="dreel"><div class="dstrip" id="dstrip0"><div class="dcell">⭐</div></div></div>' +
    '<div class="dreel"><div class="dstrip" id="dstrip1"><div class="dcell">💎</div></div></div>' +
    '<div class="dreel"><div class="dstrip" id="dstrip2"><div class="dcell">🍒</div></div></div>' +
    '</div>' +
    '<button class="btn gold" id="demoBtn">Putar Demo</button>' +
    '<div class="demo-res" id="demoRes">Ketuk Putar Demo untuk coba.</div></div>' +
    rows +
    '</div>\n' +
    '<div id="msg">' + claimLine + '</div>\n' +
    '<div style="margin-top:12px"><div style="font-size:10px;font-weight:700;letter-spacing:.22em;color:#78716c;text-transform:uppercase;margin-bottom:4px">Pemain Terkaya</div>' + topRows + '</div>\n' +
    '<div class="help">Ketuk baris game untuk lihat aturan. Ketuk menu Kasino sekali untuk langsung main (taruhan 100).<br>Koin virtual — hanya untuk hiburan, bukan uang asli.</div>'
  const extraCss = '<style>' +
    '.coin{display:inline-block;width:16px;height:16px;border-radius:50%;background:radial-gradient(circle at 35% 35%,#fef3c7,#fbbf24 55%,#b45309);vertical-align:-2px;animation:coinflip 2.6s ease-in-out infinite}' +
    '@keyframes coinflip{0%,100%{transform:rotateY(0)}50%{transform:rotateY(180deg)}}' +
    '.demo{text-align:center;padding:4px 0 12px;border-bottom:1px solid rgba(255,255,255,.07);margin-bottom:4px}' +
    '.demo-label{font-size:10px;font-weight:700;letter-spacing:.22em;color:#78716c;text-transform:uppercase;margin-bottom:10px}' +
    '.dreels{display:flex;gap:8px;justify-content:center;margin-bottom:12px}' +
    '.dreel{width:52px;height:52px;overflow:hidden;border-radius:10px;background:#0c0a09;border:1px solid rgba(255,255,255,.12);box-shadow:inset 0 4px 10px rgba(0,0,0,.7)}' +
    '.dcell{height:52px;display:flex;align-items:center;justify-content:center;font-size:30px;line-height:1}' +
    '.demo-res{font-size:12px;color:#a8a29e;margin-top:10px;min-height:16px}' +
    '.btn{border:none;border-radius:999px;padding:11px 22px;font:inherit;font-size:12px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;cursor:pointer;min-height:44px}' +
    '.btn.gold{background:#fbbf24;color:#1c1917}' +
    '.btn:disabled{opacity:.4}' +
    '.grow{border-bottom:1px solid rgba(255,255,255,.07);cursor:pointer}' +
    '.grow-head{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:11px 0}' +
    '.grow-name{font-size:13.5px;font-weight:700}' +
    '.grow-desc{font-size:11px;color:#a8a29e;margin-top:2px}' +
    '.grow-cmd{font-size:12px;font-weight:700;color:#fbbf24;white-space:nowrap}' +
    '.chev{font-size:18px;color:#78716c;transition:transform .25s}' +
    '.grow.open .chev{transform:rotate(90deg);color:#fbbf24}' +
    '.grow-detail{display:none;font-size:12px;line-height:1.65;color:#d6d3d1;padding:0 0 12px}' +
    '.grow.open .grow-detail{display:block}' +
    '</style>'
  const script = [
    'var SYMS=["🍒","🍋","🔔","⭐","💎"];',
    'function rndSym(){return SYMS[Math.floor(Math.random()*SYMS.length)]}',
    'var demoBtn=document.getElementById("demoBtn");',
    'if(demoBtn)demoBtn.addEventListener("click",function(){',
    '  if(demoBtn.disabled)return; demoBtn.disabled=true;',
    '  var res=document.getElementById("demoRes"); res.textContent="Memutar…";',
    '  var fin=[];',
    '  for(var i=0;i<3;i++){',
    '    var strip=document.getElementById("dstrip"+i);',
    '    var items=""; for(var k=0;k<11;k++)items+=\'<div class="dcell">\'+rndSym()+"</div>";',
    '    var f=rndSym(); fin.push(f); items+=\'<div class="dcell">\'+f+"</div>";',
    '    strip.innerHTML=items;',
    '    strip.animate([{transform:"translateY(0)"},{transform:"translateY(-572px)"}],{duration:700+i*300,easing:"cubic-bezier(.12,.75,.2,1)",fill:"forwards"});',
    '  }',
    '  setTimeout(function(){',
    '    res.textContent=(fin[0]===fin[1]&&fin[1]===fin[2])?"3 × "+fin[0]+" — demo! Coba yang asli: .slot 100":"Belum beruntung — ini demo, tanpa koin.";',
    '    demoBtn.disabled=false;',
    '  },1500);',
    '});',
    'var grows=document.querySelectorAll(".grow");',
    'for(var g=0;g<grows.length;g++)grows[g].addEventListener("click",function(){this.classList.toggle("open")});',
    'if(typeof window!=="undefined")window.__kasino={games:["slot","rolet","dadu"]};'
  ].join('\n')
  return card.shell({ title: 'Kasino · Claryn', body: extraCss + body, script })
}

function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

module.exports = {
  name: 'kasino',
  aliases: ['casino'],
  description: 'Lobi kasino: saldo, daftar game, dan pemain terkaya.',
  execute: async ({ sock, from, m, sender, senderName }) => {
    const db = bank.load()
    const u = bank.getUser(db, sender, senderName)
    bank.save(db)
    const html = buildHtml(u, bank.top(db, 3))
    const ok = await richHtml.sendHtml(sock, from, html, 'Kasino · Claryn')
    if (!ok) await sock.sendMessage(from, { text: '🎰 Kasino tidak tersedia di perangkat ini. Coba klien WhatsApp terbaru.' }, { quoted: m })
  }
}

module.exports._buildHtml = buildHtml
