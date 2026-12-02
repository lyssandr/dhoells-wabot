/**
 * waFormat.js — Formatter WhatsApp untuk BOTWATSAP / Claryn
 * =========================================================
 * Port JS dari core/format_text.py Claryn-Persona (Python, teruji:
 * 16 test, tabel integral, angka Rp, LaTeX -> Unicode), disesuaikan
 * ke aturan WhatsApp (bukan terminal / Rich Markdown):
 *
 *  - WhatsApp native: *tebal* (1 asterisk), _miring_, ~coret~,
 *    `inline code`. DILARANG **tebal ganda** — di WA jadi bintang
 *    berantakan.
 *  - Kode program WAJIB di dalam ``` fence, tanpa tag bahasa
 *    (WA tidak render ```js — tagnya malah tercetak).
 *    Isi kode TIDAK diubah: angka, pipa |, LaTeX di dalam kode
 *    dibiarkan apa adanya.
 *  - Tabel Markdown -> tabel monospace di dalam ``` fence, kolom
 *    diluruskan (pad), lebar kolom dibatasi supaya muat di HP.
 *    Tabel RUSAK (baris pecah, blank line di tengah, pemisah ──,
 *    separator menempel di header, pipa |x| di dalam sel) digabung
 *    dulu jadi satu baris per baris data — pelajaran dari bug
 *    tabel integral Claryn-Persona 2026-11-09.
 *  - Angka besar gaya Indonesia di prosa: 1500000 -> 1.500.000,
 *    Rp 250000, -> Rp 250.000, . Angka di kode / URL / tanggal /
 *    versi / IP / jam TIDAK diubah.
 *  - LaTeX -> Unicode: $...$, \frac, \sqrt, \int, \mathbb{R} dll.
 *  - Kartu box ╭─「...」 │ ╰ dipertahankan (itu format resmi bot),
 *    hanya ** di dalamnya yang dirapikan.
 *  - Pesan panjang dipotong rapi (splitWhatsAppMessage) di batas
 *    paragraf, max 3800 karakter per pesan (batas aman WA ~4096),
 *    tanpa membelah blok kode di tengah jalan kalau bisa dihindari.
 *  - Safety net: placeholder bocor §§§CLARYN...§§§ / \u0000 dari
 *    lapisan lain dihapus di awal & akhir format (isi aslinya
 *    sudah hilang, jadi dihapus saja — jangan tampil di chat).
 *    Inline code di dalam sel tabel direstore sebagai teks Unicode
 *    (tanpa backtick) karena di dalam fence monospace backtick
 *    hanya jadi karakter sampah.
 *
 * Semua fungsi murni (pure) dan idempotent:
 *   formatWhatsAppText(formatWhatsAppText(x)) === formatWhatsAppText(x)
 *
 * Dipakai di:
 *  - src/services/aiService.js  : finalResponse sebelum disimpan
 *    ke riwayat (menggantikan cleanWhatsAppFormatting lama sebagai
 *    lapisan luar — fungsi lama tetap dipertahankan di aiService
 *    untuk kompatibilitas, waFormat memanggilnya TIDAK, supaya
 *    tidak ada circular require).
 *  - src/commands/claryn.js     : kirim jawaban via sendFormatted
 *    (otomatis split pesan panjang).
 *  - src/commands/menu.js       : menuText lewat formatWhatsAppText
 *    (hanya merapikan ** -> *, angka, dan spasi — kartu box utuh).
 *
 * Tanpa dependensi eksternal. Node >= 18 (lookbehind regex).
 */
"use strict";

const MAX_WA_LEN = 3800;
const MAX_COL_WIDTH = 22;
const MAX_TABLE_WIDTH = 38;

// ---------------------------------------------------------------- safety net
// Placeholder internal yang bocor dari lapisan lain
// (§§§CLARYNINLINECODE0§§§ / §§§CLARYNCODEBLOCK0§§§ dari
// cleanWhatsAppFormatting lama) atau dari waFormat sendiri bila
// terpotong saat alignment/split. Isi aslinya sudah hilang —
// lebih baik tokennya dihapus daripada tampil sebagai §§§...
// di chat. Dijalankan di AWAL formatWhatsAppText (sebelum isolasi
// kode, supaya isi fence ``` ikut dibersihkan) dan di AKHIR
// (menangkap placeholder yang rusak saat alignment/split).
// Kode program yang sah tidak mengandung pola ini.
const LEAKED_SECTION_RE = /§§§[^§\n]{1,100}?§§§/g;
function stripLeakedPlaceholders(text) {
  let out = String(text);
  out = out.replace(LEAKED_SECTION_RE, "");
  out = out.replace(/§§§/g, ""); // sisa penanda yang terpotong
  out = out.replace(/\u0000[^\u0000\n]*?CLARYN(?:CODE|INLINE)\d+[^\u0000\n]*?\u0000/g, "");
  out = out.replace(/CLARYN(?:CODEBLOCK|INLINECODE|CODE|INLINE)\d*/g, "");
  out = out.replace(/\u0000/g, "");
  return out;
}

const SUB_MAP = {
  "0": "₀", "1": "₁", "2": "₂", "3": "₃", "4": "₄", "5": "₅",
  "6": "₆", "7": "₇", "8": "₈", "9": "₉", "+": "₊", "-": "₋",
  "=": "₌", "(": "₍", ")": "₎", a: "ₐ", e: "ₑ", h: "ₕ",
  i: "ᵢ", j: "ⱼ", k: "ₖ", l: "ₗ", m: "ₘ", n: "ₙ", o: "ₒ",
  p: "ₚ", r: "ᵣ", s: "ₛ", t: "ₜ", u: "ᵤ", v: "ᵥ", x: "ₓ",
};
const SUPER_MAP = {
  "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵",
  "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹", "+": "⁺", "-": "⁻",
  "=": "⁼", "(": "⁽", ")": "⁾", n: "ⁿ", i: "ⁱ", x: "ˣ", y: "ʸ",
};

function toSuper(s) {
  return String(s).split("").map((c) => SUPER_MAP[c] || c).join("");
}
function toSub(s) {
  return String(s).split("").map((c) => SUB_MAP[c] || c).join("");
}

// ---------------------------------------------------------------- angka
// Sama seperti _NUMBER_RE di format_text.py: hanya tolak koma/titik
// yang DIIKUTI digit (desimal), jadi "Rp 250000," dan "1500000."
// tetap terformat, sedangkan 1234,5 / 10.0.26300 / 100.87.181.9
// / 2026-11-09 / 07:30 aman.
const NUMBER_RE = /(?<![\d.,/:\-])(\d{4,})(?!\d)(?!\.\d)(?!,[0-9])(?!-\d)/g;

function formatNumbersInText(text) {
  return String(text).replace(NUMBER_RE, (_, digits) => {
    // JANGAN format nomor HP / ID: 12+ digit, atau 10-13 digit
    // berawalan 62 / 08 — itu nomor yang harus bisa di-copy utuh.
    if (digits.length >= 12) return digits;
    if (digits.length >= 10 && /^(62|08)/.test(digits)) return digits;
    // JANGAN format tahun: angka 4 digit 1900-2099 ("09 November 2026",
    // "PTA 2026/2027") harus tetap utuh, bukan "2.026".
    if (/^(19|20)\d\d$/.test(digits)) return digits;
    const n = Number(digits);
    if (!Number.isSafeInteger(n)) return digits;
    return n.toLocaleString("id-ID"); // 1500000 -> 1.500.000
  });
}

// ---------------------------------------------------------------- LaTeX
const LATEX_CMDS = {
  "\\int": "∫", "\\iint": "∬", "\\iiint": "∭", "\\oint": "∮",
  "\\sum": "∑", "\\prod": "∏", "\\sqrt": "√", "\\pi": "π",
  "\\infty": "∞", "\\pm": "±", "\\mp": "∓", "\\neq": "≠", "\\ne": "≠",
  "\\leq": "≤", "\\geq": "≥", "\\le": "≤", "\\ge": "≥",
  "\\times": "×", "\\div": "÷", "\\cdot": "·", "\\approx": "≈",
  "\\equiv": "≡", "\\rightarrow": "→", "\\leftarrow": "←",
  "\\Rightarrow": "⇒", "\\Leftarrow": "⇐", "\\leftrightarrow": "↔",
  "\\Leftrightarrow": "⇔", "\\partial": "∂", "\\nabla": "∇",
  "\\alpha": "α", "\\beta": "β", "\\gamma": "γ", "\\delta": "δ",
  "\\epsilon": "ε", "\\theta": "θ", "\\lambda": "λ", "\\mu": "μ",
  "\\sigma": "σ", "\\phi": "φ", "\\omega": "ω", "\\Delta": "Δ",
  "\\Sigma": "∑", "\\Omega": "Ω", "\\in": "∈", "\\notin": "∉",
  "\\subset": "⊂", "\\subseteq": "⊆", "\\cup": "∪", "\\cap": "∩",
  "\\forall": "∀", "\\exists": "∃", "\\emptyset": "∅",
  "\\land": "∧", "\\wedge": "∧", "\\lor": "∨", "\\vee": "∨",
  "\\neg": "¬", "\\lnot": "¬", "\\oplus": "⊕", "\\otimes": "⊗",
  "\\top": "⊤", "\\bot": "⊥", "\\lim": "lim",
  "\\sin": "sin", "\\cos": "cos", "\\tan": "tan", "\\ln": "ln", "\\log": "log",
};
const GREEK = {
  alpha: "α", beta: "β", gamma: "γ", Gamma: "Γ", delta: "δ", Delta: "Δ",
  epsilon: "ε", zeta: "ζ", eta: "η", theta: "θ", Theta: "Θ", iota: "ι",
  kappa: "κ", lambda: "λ", Lambda: "Λ", mu: "μ", nu: "ν", xi: "ξ",
  pi: "π", rho: "ρ", sigma: "σ", Sigma: "∑", tau: "τ", phi: "φ",
  Phi: "Φ", chi: "χ", psi: "ψ", Psi: "Ψ", omega: "ω", Omega: "Ω",
};

function readBraced(s, start) {
  if (s[start] !== "{") return [null, start];
  let depth = 0;
  for (let i = start; i < s.length; i++) {
    if (s[i] === "{") depth++;
    else if (s[i] === "}") {
      depth--;
      if (depth === 0) return [s.slice(start + 1, i), i + 1];
    }
  }
  return [null, start];
}

function convertLatexMath(expr) {
  let out = "";
  let i = 0;
  while (i < expr.length) {
    if (expr.startsWith("\\frac", i)) {
      let j = i + 5;
      const [a, j2] = readBraced(expr, j);
      const [b, j3] = readBraced(expr, j2);
      if (a !== null && b !== null) {
        out += `(${convertLatexMath(a)})/(${convertLatexMath(b)})`;
        i = j3; continue;
      }
    }
    if (expr.startsWith("\\sqrt", i)) {
      let j = i + 5;
      let prefix = "";
      if (expr[j] === "[") {
        const end = expr.indexOf("]", j);
        if (end !== -1) { prefix = toSuper(expr.slice(j + 1, end)); j = end + 1; }
      }
      const [a, j2] = readBraced(expr, j);
      if (a !== null) { out += `${prefix}√(${convertLatexMath(a)})`; i = j2; continue; }
      out += "√"; i = j; continue;
    }
    if (expr.startsWith("\\mathbb", i) || expr.startsWith("\\mathbf", i) ||
        expr.startsWith("\\mathcal", i) || expr.startsWith("\\mathfrak", i)) {
      const brace = expr.indexOf("{", i);
      const [inner, j] = readBraced(expr, brace);
      if (inner !== null) {
        const map = { R: "ℝ", N: "ℕ", Z: "ℤ", Q: "ℚ", C: "ℂ", P: "ℙ" };
        out += map[inner] || inner; i = j; continue;
      }
    }
    if (expr.startsWith("^{", i)) {
      const [inner, j] = readBraced(expr, i + 1);
      if (inner !== null) { out += toSuper(inner); i = j; continue; }
    }
    if (expr.startsWith("_{", i)) {
      const [inner, j] = readBraced(expr, i + 1);
      if (inner !== null) { out += toSub(inner); i = j; continue; }
    }
    if ((expr[i] === "^" || expr[i] === "_") && i + 1 < expr.length) {
      const ch = expr[i + 1];
      if (ch !== "(" && ch !== ")") {
        out += expr[i] === "^" ? toSuper(ch) : toSub(ch);
        i += 2; continue;
      }
    }
    if (expr.startsWith("\\left", i) || expr.startsWith("\\right", i)) { i += 5; continue; }
    if (expr.startsWith("\\|", i)) { out += "|"; i += 2; continue; }
    if (expr.startsWith("\\pmod", i)) {
      const [a, j] = readBraced(expr, i + 5);
      if (a !== null) { out += `(mod ${a})`; i = j; continue; }
    }
    if (expr.startsWith("\\bmod", i)) { out += "mod"; i += 5; continue; }
    if (expr.startsWith("\\text", i) || expr.startsWith("\\mathrm", i)) {
      const brace = expr.indexOf("{", i);
      const [inner, j] = readBraced(expr, brace);
      if (inner !== null) { out += inner; i = j; continue; }
    }
    let matched = false;
    for (const cmd of Object.keys(LATEX_CMDS).sort((a, b) => b.length - a.length)) {
      if (expr.startsWith(cmd, i)) {
        const after = expr[i + cmd.length] || "";
        if (/[a-zA-Z]/.test(after)) continue;
        out += LATEX_CMDS[cmd]; i += cmd.length; matched = true; break;
      }
    }
    if (matched) continue;
    if (expr[i] === "\\" && i + 1 < expr.length && "()[]{}".includes(expr[i + 1])) {
      out += expr[i + 1]; i += 2; continue;
    }
    if (expr[i] === "\\") { i += 1; continue; } // perintah tak dikenal: buang backslash
    out += expr[i]; i += 1;
  }
  return out.trim();
}

function latexToUnicode(text) {
  let s = String(text);
  s = s.replace(/\$\$([\s\S]*?)\$\$/g, (_, e) => convertLatexMath(e));
  s = s.replace(/\$([^$\n]+)\$/g, (_, e) => convertLatexMath(e));
  // \alpha lepas (di luar $...$)
  for (const [k, v] of Object.entries(GREEK)) {
    s = s.replace(new RegExp(`\\\\+${k}\\b`, "g"), v);
  }
  if (s.includes("\\")) s = convertLatexMath(s);
  return s;
}

// ---------------------------------------------------------------- tabel
const SEP_CELL_RE = /^:?-+:?$/;

// Pipa nilai mutlak |x|, |cos x|, |1/x| di dalam sel tabel: pipanya
// BUKAN pemisah kolom. Lindungi dulu sebelum split, pulihkan sesudah.
// Pola: pipa + langsung huruf/angka (tanpa spasi) + isi pendek + pipa.
// Sel tabel asli selalu ditulis "| isi |" (spasi setelah pipa), jadi
// tidak kena pola ini; baris separator "|---|---|" juga tidak (isinya
// hanya '-' tanpa huruf/angka di awal).
const ABS_PIPE_RE = /\|([A-Za-z0-9](?:[^|]{0,6}[A-Za-z0-9])?)\|/g;
function splitRowCells(rowText) {
  // Pecah di pipa yang TIDAK di-escape (\|), hormati |x| di dalam sel.
  const absParts = [];
  const protectedText = String(rowText).replace(ABS_PIPE_RE, (_, inner) => {
    const ph = `\u0000ABS${absParts.length}\u0000`;
    absParts.push(inner);
    return ph;
  });
  const parts = protectedText.split(/(?<!\\)\|/);
  const cells = parts.map((p) => p.trim().replace(/\\\|/g, "|")
    .replace(/\u0000ABS(\d+)\u0000/g, (_, i) => `|${absParts[Number(i)]}|`));
  while (cells.length && cells[0] === "") cells.shift();
  while (cells.length && cells[cells.length - 1] === "") cells.pop();
  return cells;
}

function isRowSeparatorLine(line) {
  const s = line.trim();
  if (!s) return false;
  if (/^[─—]{2,}$/.test(s)) return true;
  const m = s.match(/^(.*?)\s*[─—]{3,}\s*$/);
  return Boolean(m && m[1] && !m[1].includes("|"));
}

function mergeSurplusCells(cells, ncols) {
  // 1) label "Syarat:" + kurung belum tertutup digabung dulu.
  const merged = [];
  for (const cell of cells) {
    if (!cell) continue;
    if (merged.length && merged[merged.length - 1].endsWith(":")) {
      merged[merged.length - 1] += " " + cell;
    } else if (merged.length &&
      (merged[merged.length - 1].match(/\(/g) || []).length >
      (merged[merged.length - 1].match(/\)/g) || []).length) {
      merged[merged.length - 1] += "|" + cell;
    } else merged.push(cell);
  }
  // 2) sel lanjutan pendek (huruf kecil / ∫ / "(") digabung.
  // BUG FIX (2026-11-09, kasus korpus 02): sel pertama yang berupa
  // NOMOR baris ("3") TIDAK BOLEH menelan sel berikutnya — "eˣ" di
  // kolom Rumus bukan lanjutan nomor, melainkan sel sendiri. Tanpa
  // penjaga ini, baris 3 jadi "3 eˣ | eˣ + C | ...".
  const firstIsNumber = /^\d+$/.test(merged[0] || "");
  while (merged.length > ncols) {
    let done = false;
    for (let idx = 1; idx < merged.length; idx++) {
      if (firstIsNumber && idx === 1) continue;
      const cell = merged[idx];
      const first = cell[0] || "";
      if ((/[a-z∫∬√∑∏π(]/.test(first)) && cell.length <= 20 &&
          !cell.includes(" + ") && !cell.includes(" - ") && !cell.includes(" = ")) {
        merged[idx - 1] += " " + cell;
        merged.splice(idx, 1); done = true; break;
      }
    }
    if (!done) {
      merged[merged.length - 2] += " " + merged[merged.length - 1];
      merged.pop();
    }
  }
  while (merged.length < ncols) merged.push("");
  return merged;
}

const NUMBERED_ROW_RE = /^\|\s*\d+\s*\|/;
function repairTableBlock(block) {
  // Pisah chunk per baris data, dipisah garis ──.
  // BUG FIX (2026-11-09, kasus korpus 02): blank line TIDAK memisah
  // chunk di versi lama, jadi baris "| 5 | sin x |" yang dipisah blank
  // dari baris 4 ikut tersedot ke chunk baris 4 dan hilang (tersedot
  // jadi ekor sel Hasil, lalu terpotong "…"). Aturan baru: baris
  // bernomor "| 5 | ..." MEMULAI chunk baru bila chunk berjalan sudah
  // punya satu baris bernomor — baris lanjutan "| Syarat: ... |"
  // (bukan nomor) tetap menempel ke baris sebelumnya.
  const chunks = [[]];
  for (const ln of block) {
    const s = ln.trim();
    if (!s) continue;
    if (isRowSeparatorLine(s)) {
      const label = s.replace(/[─—]{2,}\s*$/, "").trim();
      if (label) chunks[chunks.length - 1].push(label);
      if (chunks[chunks.length - 1].length) chunks.push([]);
      continue;
    }
    if (NUMBERED_ROW_RE.test(s) &&
        chunks[chunks.length - 1].some((x) => NUMBERED_ROW_RE.test(x))) {
      chunks.push([]);
    }
    chunks[chunks.length - 1].push(s);
  }
  const list = chunks.filter((c) => c.length);
  if (!list.length) return [];

  const chunkCells = (chunk) => {
    // Gabung baris-baris chunk: pakai " | " sebagai pemisah bila
    // batasnya TIDAK punya pipa ("| 3 | e^x" + "e^x + C |" -> fungsi
    // dan hasil tetap di kolom berbeda), pakai spasi bila salah satu
    // sisi sudah punya pipa. Tanpa ini, "e^x e^x + C" menyatu jadi
    // satu sel dan Syarat ikut tergeser.
    let joined = "";
    for (const ln of chunk) {
      if (!joined) joined = ln;
      else if (joined.trimEnd().endsWith("|") || ln.trimStart().startsWith("|")) joined += " " + ln;
      else joined += " | " + ln;
    }
    joined = joined.replace(/\s+/g, " ").trim();
    joined = joined.replace(/^(\d{1,3})\s+(?=\S)/, "$1 | ");
    return splitRowCells(joined).filter(Boolean);
  };
  const allCells = list.map(chunkCells);

  let headerCells = null;
  let ncols = 0;
  if (allCells.length) {
    const cells = allCells[0];
    const sepPos = cells.map((c, k) => (SEP_CELL_RE.test(c) ? k : -1)).filter((k) => k >= 0);
    if (sepPos.length) {
      ncols = Math.max(sepPos.length, 1);
      if (sepPos[0] > 0) headerCells = cells.slice(0, sepPos[0]);
      const rest = cells.slice(sepPos[sepPos.length - 1] + 1);
      allCells[0] = rest;
    }
  }
  if (headerCells === null) {
    headerCells = allCells[0];
    allCells.splice(0, 1);
    ncols = Math.max(headerCells.length, 1);
  }
  headerCells = mergeSurplusCells(headerCells, ncols);
  const rows = [];
  for (const cells of allCells) {
    if (!cells.length) continue;
    rows.push(mergeSurplusCells(cells, ncols));
  }
  const out = ["| " + headerCells.join(" | ") + " |",
    "| " + Array(ncols).fill(":---:").join(" | ") + " |"];
  for (const r of rows) out.push("| " + r.join(" | ") + " |");
  return out;
}

function alignTableLines(tableLines) {
  // tableLines: baris Markdown utuh (header + separator + data).
  const rows = tableLines.map(splitRowCells);
  const ncols = Math.max(...rows.map((r) => r.length), 1);
  const widths = Array(ncols).fill(3);
  // BUG FIX idempotency (2026-11-09, kasus korpus 02): baris separator
  // (":---:") JANGAN ikut menghitung lebar — ":---:" 5 char membuat
  // kolom "No" jadi 5, sementara realign di aiService.js (yang benar)
  // menghitung 4 dari isi asli; pass ke-2 jadi menyempit 1 char dan
  // pipeline tidak idempotent. Separator diregenerasi dari widths.
  const widthRows = rows.length > 1 ? [rows[0], ...rows.slice(2)] : rows;
  // BUG FIX (2026-11-09, kasus korpus 02): kolom TERAKHIR tidak boleh
  // dipangkas 22 karakter — sel "ln |x| + C Syarat: x ≠ 0" (24 char)
  // terpotong jadi "ln |x| + C Syar…" dan info Syarat HILANG. Kolom
  // terakhir boleh sampai 60 char (tidak ada kolom sesudahnya, jadi
  // tidak merusak kelurusan kolom lain); kolom tengah tetap max 22.
  // Loop pangkas total-width dihapus sekalian: ia memangkas kolom
  // terlebar apa pun (termasuk terakhir) dan memakan konten. Lebih
  // baik satu baris sedikit lebih lebar daripada rumus yang hilang.
  for (const row of widthRows) {
    row.forEach((c, i) => {
      const cap = i === ncols - 1 ? 60 : MAX_COL_WIDTH;
      widths[i] = Math.max(widths[i], Math.min((c || "").length, cap));
    });
  }
  const pad = (s, len) => {
    const t0 = s || "";
    // Sel berisi placeholder internal (\u0000...) JANGAN dipotong:
    // memotongnya merusak token sehingga restore gagal dan
    // fragmen "CLARYNINLINE…" bocor ke chat (bug tabel integral).
    if (t0.includes("\u0000")) return t0 + " ".repeat(Math.max(0, len - t0.length));
    const t = t0.length > len ? t0.slice(0, len - 1) + "…" : t0;
    return t + " ".repeat(Math.max(0, len - t.length));
  };
  const lines = [];
  lines.push(rows[0].map((c, i) => pad(c, widths[i])).join(" | "));
  lines.push(widths.map((w) => "-".repeat(w)).join("-+-"));
  for (const r of rows.slice(2)) {
    lines.push(r.map((c, i) => pad(c || "", widths[i])).join(" | "));
  }
  return lines;
}

function fixTables(lines) {
  const out = [];
  let i = 0;
  let inFence = false;
  while (i < lines.length) {
    const line = lines[i];
    if (/^\s*```/.test(line)) { inFence = !inFence; out.push(line); i++; continue; }
    if (inFence || !line.includes("|")) { out.push(line); i++; continue; }
    // Kumpulkan blok tabel: baris pipa, blank, ──, lanjutan pendek.
    const block = [line];
    let j = i + 1;
    while (j < lines.length) {
      const nxt = lines[j];
      if (/^\s*```/.test(nxt) || nxt.trim().startsWith("#")) break;
      if (/^[\s─—\-=_]{20,}$/.test(nxt.trim())) break;
      if (/^[-*_]{3,}$/.test(nxt.trim())) break;
      if (nxt.includes("|") || isRowSeparatorLine(nxt.trim())) { block.push(nxt); j++; continue; }
      if (!nxt.trim()) {
        let k = j + 1;
        while (k < lines.length && !lines[k].trim()) k++;
        const nb = k < lines.length ? lines[k].trim() : "";
        // Lanjutan tabel harus pipa / pemisah, ATAU fragmen sel
        // (huruf kecil, angka, simbol matematika) — BUKAN judul
        // baru (**Judul**, # Heading, atau baris tebal lainnya).
        const isCellFragment = nb.length < 60 && nb.length > 0 &&
          !nb.startsWith("#") && !nb.startsWith("*") && !nb.startsWith("`") &&
          (/^[a-z0-9∫∬√∑∏π(]/.test(nb) || nb.includes("|"));
        if (k < lines.length && (lines[k].includes("|") || isRowSeparatorLine(nb) ||
            isCellFragment)) { block.push(nxt); j++; continue; }
        break;
      }
      const lookahead = lines.slice(j + 1, j + 6);
      const prev = [...block].reverse().find((x) => x.trim()) || "";
      const isCellFragment = nxt.trim().length < 60 && nxt.trim().length > 0 &&
        !nxt.trim().startsWith("#") && !nxt.trim().startsWith("*") &&
        !nxt.trim().startsWith("`") && /^[a-z0-9∫∬√∑∏π(]/.test(nxt.trim());
      if (lookahead.some((x) => x.includes("|") || isRowSeparatorLine(x.trim())) ||
          (prev.includes("|") && isCellFragment)) { block.push(nxt); j++; continue; }
      break;
    }
    const broken = block.some((x) => !x.trim() || isRowSeparatorLine(x.trim()));
    let repaired;
    if (broken) repaired = repairTableBlock(block);
    else {
      const header = splitRowCells(block[0]);
      const ncols = header.length;
      const norm = [];
      for (const row of block) {
        let cells = splitRowCells(row);
        if (cells.length && cells.every((c) => SEP_CELL_RE.test(c))) { norm.push("| " + cells.join(" | ") + " |"); continue; }
        if (ncols && cells.length > ncols) cells = mergeSurplusCells(cells, ncols);
        norm.push("| " + cells.join(" | ") + " |");
      }
      if (norm.length >= 2 && !/^\|[\s:|-]+\|$/.test(norm[1])) {
        norm.splice(1, 0, "| " + Array(ncols).fill("---").join(" | ") + " |");
      }
      repaired = norm;
    }
    if (repaired && repaired.length >= 2) {
      out.push("```");
      out.push(...alignTableLines(repaired));
      out.push("```");
    } else {
      out.push(...block);
    }
    i = j;
  }
  return out;
}

// ---------------------------------------------------------------- inti
function splitProseSegments(text) {
  // Pisah fence code (biarkan utuh) vs prosa.
  const segments = [];
  const lines = String(text).split("\n");
  let buf = [], inFence = false, bufIsCode = false;
  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      if (!inFence) {
        if (buf.length) segments.push({ code: bufIsCode, text: buf.join("\n") });
        buf = [line]; bufIsCode = true; inFence = true;
      } else {
        buf.push(line);
        segments.push({ code: true, text: buf.join("\n") });
        buf = []; bufIsCode = false; inFence = false;
      }
      continue;
    }
    buf.push(line);
  }
  if (buf.length) segments.push({ code: bufIsCode, text: buf.join("\n") });
  return segments;
}

function convertCaret(text) {
  // x^2 -> x², x_1 -> x₁, Z_6 -> Z₆ — hanya bila menempel di
  // huruf/angka sebelumnya (jadi _miring_ WA dan e^(kx) aman).
  let s = String(text);
  s = s.replace(/([A-Za-z0-9])\^\{([0-9a-z+\-]+)\}/g, (_, p, inner) => p + toSuper(inner));
  s = s.replace(/([A-Za-z0-9])_(\{([0-9a-z+\-]+)\})/g, (_, p, __, inner) => p + toSub(inner));
  s = s.replace(/([A-Za-z0-9])\^([0-9a-z])/g, (_, p, c) => p + (SUPER_MAP[c] || c));
  s = s.replace(/([A-Za-z0-9])_([0-9a-z])/g, (_, p, c) => p + (SUB_MAP[c] || c));
  return s;
}

function formatProse(text) {
  let s = String(text);
  // Hapus <think> internal model (tidak boleh bocor ke WA)
  s = s.replace(/<(?:think|thought)>[\s\S]*?<\/(?:think|thought)>/gi, "");
  s = s.replace(/<\/?(?:think|thought)>/gi, "");
  // Scrub API key DULU, sebelum format angka (angka di dalam key
  // tidak boleh ikut diformat jadi 1.234.567.890 dan merusak pola).
  s = s.replace(/sk-[a-zA-Z0-9_\-]{20,}/g, "[REDACTED_API_KEY]");
  s = s.replace(/AIza[0-9A-Za-z\-_]{35}/g, "[REDACTED_API_KEY]");
  // LaTeX + angka (prosa saja — pemanggil sudah memisahkan kode)
  s = latexToUnicode(s);
  s = convertCaret(s);
  s = formatNumbersInText(s);
  // Link markdown -> *Teks* (url) — WA tidak punya inline link
  s = s.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, "*$1* ($2)");
  // **bold** / __bold__ -> *bold* ; ~~coret~~ -> ~coret~
  s = s.replace(/\*\*([^*\n]+)\*\*/g, "*$1*");
  s = s.replace(/__([^_\n]+)__/g, "*$1*");
  s = s.replace(/~~([^~\n]+)~~/g, "~$1~");
  // Heading Markdown -> *JUDUL* (WA tidak punya heading)
  s = s.replace(/^#{1,6}\s+(.+)$/gm, "*$1*");
  s = s.replace(/^#{1,6}\s*$/gm, "");
  // Bullet - / * -> •  (tapi JANGAN sentuh baris kartu box ╭ │ ╰)
  s = s.split("\n").map((ln) => {
    if (/^\s*[╭╰│]/.test(ln)) return ln;
    return ln.replace(/^[ \t]*[-*]\s+(.+)$/, "• $1");
  }).join("\n");
  // Garis panjang dekoratif -> --- (kecuali di kartu box)
  s = s.split("\n").map((ln) =>
    (/^\s*[╭╰│]/.test(ln) ? ln : ln.replace(/^[\s─—\-=_]{20,}$/, "---"))
  ).join("\n");
  // Dulls lama -> Musa (peninggalan persona lama)
  s = s.replace(/\bDulls\b/g, "Musa").replace(/\bdulls\b/g, "Musa");
  return s;
}

function closeUnclosed(text) {
  const lines = String(text).split("\n");
  let fenceOpen = false;
  for (const ln of lines) if (/^\s*```/.test(ln)) fenceOpen = !fenceOpen;
  if (fenceOpen) lines.push("```");
  return lines.map((ln) => {
    if (/^\s*```/.test(ln)) return ln;
    if ((ln.match(/`/g) || []).length % 2 === 1) ln += "`";
    const stripped = ln.replace(/`[^`]*`/g, "");
    if ((stripped.match(/\*/g) || []).length % 2 === 1 && /\*[^*\n]+$/.test(ln)) ln += "*";
    return ln;
  }).join("\n");
}

function formatWhatsAppText(text) {
  if (!text) return "";
  let s = String(text);
  s = stripLeakedPlaceholders(s); // safety net awal (termasuk isi fence)
  s = s.replace(/\[[0-9;?]*[A-Za-z]/g, ""); // ANSI
  s = s.replace(/�/g, "");
  s = s.replace(/\r\n?/g, "\n").replace(/\t/g, "    ");

  // 1) Isolasi blok kode: bersihkan tag bahasa (```js -> ```), jaga isinya.
  const codeBlocks = [];
  s = s.replace(/```([\s\S]*?)```/g, (match) => {
    const clean = match.replace(/^```[a-zA-Z0-9_\-\+]+\s*\n/, "```\n");
    const ph = `\u0000CLARYNCODE${codeBlocks.length}\u0000`;
    codeBlocks.push(clean);
    return ph;
  });
  // Fence yang belum tertutup: tutup di akhir
  if ((s.match(/```/g) || []).length % 2 === 1) s += "\n```";

  // 2) Isolasi inline code `...`
  const inlineCodes = [];
  s = s.replace(/`([^`\n]+)`/g, (match) => {
    const ph = `\u0000CLARYNINLINE${inlineCodes.length}\u0000`;
    inlineCodes.push(match);
    return ph;
  });

  // 3) Format prosa (LaTeX, angka, ** -> *, heading, bullet)
  //    Inline code dijaga lewat placeholder di atas; tabel ditangani
  //    setelah ini, di level baris.
  const proseLines = formatProse(s).split("\n");

  // 4) Diagram ASCII box-drawing -> fence ```text
  const fencedAscii = [];
  {
    let i = 0;
    while (i < proseLines.length) {
      const ln = proseLines[i];
      if (/[┌┐└┘│├┤┬┴┼╱╲▼▲]/.test(ln) && !/^\s*[╭╰│]/.test(ln)) {
        const block = [ln]; i++;
        while (i < proseLines.length &&
          (/[┌┐└┘│├┤┬┴┼╱╲▼▲]/.test(proseLines[i]) || proseLines[i].trim().length < 80)) {
          if (proseLines[i].trim().startsWith("#") || /^\s*```/.test(proseLines[i])) break;
          block.push(proseLines[i]); i++;
        }
        while (block.length && !block[block.length - 1].trim()) block.pop();
        fencedAscii.push("```text", ...block, "```");
      } else { fencedAscii.push(ln); i++; }
    }
  }

  // 5) Tabel (utuh / rusak) -> monospace fence
  let lines = fixTables(fencedAscii);

  // 6) Pulihkan inline code + code blocks
  s = lines.join("\n");
  inlineCodes.forEach((code, idx) => {
    const ph = `\u0000CLARYNINLINE${idx}\u0000`;
    const pos = s.indexOf(ph);
    if (pos === -1) return; // terpotong saat alignment -> final strip membersihkannya
    // Di dalam fence (mis. tabel monospace), backtick hanya jadi
    // karakter sampah: restore sebagai teks Unicode polos.
    const insideFence = (s.slice(0, pos).match(/```/g) || []).length % 2 === 1;
    if (insideFence) {
      const inner = code.replace(/^`/, "").replace(/`$/, "");
      s = s.split(ph).join(convertCaret(latexToUnicode(inner)));
    } else {
      s = s.split(ph).join(code);
    }
  });
  codeBlocks.forEach((code, idx) => { s = s.split(`\u0000CLARYNCODE${idx}\u0000`).join(code); });

  // 7) Rapikan: tutup fence/bold yang belum tertutup, spasi ekor,
  //    maksimal 2 blank line berurutan.
  s = closeUnclosed(s);
  s = s.replace(/[ \t]+$/gm, "");
  s = s.replace(/\n{4,}/g, "\n\n\n");
  s = s.replace(/([^\n])\n(\*[^*\n]+\*\n?)/g, "$1\n\n$2"); // blank sebelum heading WA
  s = stripLeakedPlaceholders(s); // safety net akhir: tidak ada placeholder mentah ke WA
  return s.trim();
}

// Alias: nama lama yang dipakai di beberapa tempat
const cleanWhatsAppFormatting = formatWhatsAppText;

// ---------------------------------------------------------------- split
// Hitung backtick inline (di luar fence) — ganjil = sedang di dalam `...`.
function countInlineBackticks(text) {
  let n = 0;
  let inFence = false;
  for (const line of String(text).split("\n")) {
    if (/^\s*```/.test(line)) { inFence = !inFence; continue; }
    if (inFence) continue;
    n += (line.match(/`/g) || []).length;
  }
  return n;
}

// Apakah posisi pos di dalam span inline code `...` (di luar fence)?
function insideInlineCode(text, pos) {
  let inFence = false;
  let inInline = false;
  for (let i = 0; i < pos; i++) {
    if (String(text).startsWith("```", i)) { inFence = !inFence; i += 2; continue; }
    if (!inFence && text[i] === "`") inInline = !inInline;
  }
  return inInline && !inFence;
}

function splitWhatsAppMessage(text, maxLen = MAX_WA_LEN) {
  const formatted = formatWhatsAppText(text);
  if (formatted.length <= maxLen) return [formatted];
  const chunks = [];
  let rest = formatted;
  while (rest.length > maxLen) {
    // Cari titik potong terbaik: \n\n, lalu \n, lalu spasi — sebelum maxLen.
    let cut = -1;
    for (const sep of ["\n\n", "\n", " "]) {
      const idx = rest.lastIndexOf(sep, maxLen);
      if (idx > maxLen * 0.5) { cut = idx + sep.length; break; }
    }
    if (cut <= 0) cut = maxLen;
    // Jangan belah inline code `...` di tengah: geser titik potong
    // ke sesudah backtick penutup (bila masih dalam batas aman WA).
    if (insideInlineCode(rest, cut)) {
      const close = rest.indexOf("`", cut);
      if (close !== -1 && close < maxLen + 200) {
        const nl = rest.indexOf("\n", close);
        cut = nl !== -1 && nl < maxLen + 200 ? nl + 1 : close + 1;
      }
    }
    let chunk = rest.slice(0, cut).trim();
    let nextRest = rest.slice(cut).trim();
    // Fallback: kalau masih membelah inline code, tutup di chunk ini
    // dan buka lagi di chunk berikut (mirip penanganan fence).
    if (countInlineBackticks(chunk) % 2 === 1) {
      chunk += "`";
      nextRest = "`" + nextRest;
    }
    // Jangan belah blok kode: kalau chunk membuka fence tanpa menutup,
    // tutup di sini dan buka lagi di chunk berikutnya.
    const fences = (chunk.match(/```/g) || []).length;
    let reopen = false;
    if (fences % 2 === 1) { chunk += "\n```"; reopen = true; }
    chunks.push(stripLeakedPlaceholders(chunk));
    rest = (reopen ? "```\n" : "") + nextRest;
  }
  if (rest.trim()) chunks.push(stripLeakedPlaceholders(rest.trim()));
  return chunks;
}

// ---------------------------------------------------------------- kirim
async function sendFormatted(sock, from, text, options = {}) {
  const { quoted, mentions } = options;
  const chunks = splitWhatsAppMessage(text);
  let lastMsg = null;
  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    const chunkMentions = mentions && mentions.length
      ? mentions.filter((jid) => {
          const num = String(jid).split("@")[0].replace(/^62/, "").replace(/^0/, "");
          return chunk.includes(num) || chunk.includes(String(jid).split("@")[0]);
        })
      : undefined;
    const payload = { text: chunk };
    if (chunkMentions && chunkMentions.length) payload.mentions = chunkMentions;
    else if (mentions && mentions.length && i === 0) payload.mentions = mentions;
    // Hanya pesan pertama yang di-quote, sisanya nyambung biasa.
    lastMsg = i === 0 && quoted
      ? await sock.sendMessage(from, payload, { quoted })
      : await sock.sendMessage(from, payload);
    if (i < chunks.length - 1) await new Promise((r) => setTimeout(r, 350));
  }
  return lastMsg;
}

module.exports = {
  formatWhatsAppText,
  cleanWhatsAppFormatting,
  splitWhatsAppMessage,
  sendFormatted,
  MAX_WA_LEN,
};
