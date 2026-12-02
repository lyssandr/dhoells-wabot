// Tema bersama kartu kasino (selaras dengan desain gelas v2):
// latar hitam hangat, satu aksen emas, judul serif, UI minimal tanpa hiasan generik.
'use strict'

const CSS = `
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
`

function shell({ title, body, script = '' }) {
  return "<!doctype html>\n<html lang=\"id\">\n<head>\n<meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width,initial-scale=1,user-scalable=no\">\n<title>" + title + "</title>\n<style>" + CSS + "</style>\n</head>\n<body>\n<div class=\"wrap\"><div class=\"game\" id=\"game\">\n<div class=\"in\">\n" + body + "\n</div>\n</div></div>\n<script>(function(){\n\"use strict\";\n" + script + "\n})();</script>\n</body>\n</html>\n"
}

module.exports = { CSS, shell }
