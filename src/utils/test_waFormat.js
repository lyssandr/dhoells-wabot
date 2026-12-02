const assert = require("node:assert/strict");
const { formatWhatsAppText: f, splitWhatsAppMessage: split } = require("./waFormat");

// 1. Angka Rp + angka besar, koma/titik akhir kalimat tetap ke-format
assert.equal(f("Harganya Rp 250000, dan total 1500000."), "Harganya Rp 250.000, dan total 1.500.000.");
// Desimal / versi / IP / tanggal / jam TIDAK diubah
assert.equal(f("Nilai 1234,5 dan versi 10.0.26300 IP 100.87.181.9 tanggal 2026-11-09 jam 07:30"), "Nilai 1234,5 dan versi 10.0.26300 IP 100.87.181.9 tanggal 2026-11-09 jam 07:30");
// 2. Bold markdown -> WA native, heading -> *...*
assert.equal(f("**Tugas** penting\n## Jadwal Kuliah"), "*Tugas* penting\n\n*Jadwal Kuliah*");
// 3. LaTeX
assert.equal(f("Hitung $\\frac{1}{x}$ dan $\\int f(x) dx$ di $\\mathbb{R}$"), "Hitung (1)/(x) dan ∫ f(x) dx di ℝ");
// 4. Kode program: isi TIDAK diubah (angka & pipa di dalam kode aman)
const code = f("```c\nint x = 1500000;\nif (a | b) { }\n```");
assert.ok(code.includes("1500000"), "angka di kode jangan diformat: " + code);
assert.ok(code.includes("a | b"), "pipa di kode jangan jadi tabel: " + code);
assert.ok(code.startsWith("```\nint"), "tag bahasa dihapus: " + code);
// COBOL
const cobol = f("```cobol\nIDENTIFICATION DIVISION.\n```");
assert.ok(cobol.startsWith("```\nIDENTIFICATION"), cobol);
// 5. Tabel utuh -> monospace, kolom lurus
const table = f("| p | q | p ∧ q |\n|---|---|---|\n| T | T | T |\n| T | F | F |");
assert.ok(table.startsWith("```\n"), table);
assert.ok(table.includes("p ∧ q"), table);
assert.ok(!table.includes("|---|---|"), "separator markdown harus jadi garis monospace: " + table);
// 6. Tabel rusak: baris pecah + separator menempel header
const broken = f("| No | Rumus | Hasil |\n|---|---|---|\n| 1 | x^2 |\n\n∫ x dx |\n──\n| 2 | x^3 | x^4/4 |");
assert.ok(broken.includes("x²"), "pangkat harus jadi unicode: " + broken);
assert.ok(broken.split("\n").filter((l) => l.startsWith("|")).length >= 2 || broken.includes("```"), broken);
// 7. Kartu box dipertahankan, ** di dalamnya dirapikan
const card = f("╭─「 📚 *TUGAS* 」\n│ 📌 **Mata Kuliah:** Matematika\n╰───");
assert.ok(card.includes("╭─「"), card);
assert.ok(!card.includes("**Mata Kuliah:**"), card);
// 8. Idempotent
const sample = "**Halo** Rp 1500000\n| a | b |\n|---|---|\n| 1 | 2 |\n```js\nlet x = 1;\n```";
assert.equal(f(f(sample)), f(sample));
// 9. Split pesan panjang: tidak ada chunk > 3800, tidak belah kode seenaknya
const long = ("Paragraf penting. ".repeat(400)) + "\n```js\nlet a = 1;\n```";
const chunks = split(long);
assert.ok(chunks.length > 1, "harus ter-split");
assert.ok(chunks.every((c) => c.length <= 3800), "chunk kepanjangan: " + chunks.map((c) => c.length));
// 9b. Nomor HP jangan diformat (harus bisa di-copy utuh)
assert.equal(f("Nomor: 6281234567890 dan 085975216127"), "Nomor: 6281234567890 dan 085975216127");
// 9c. Judul tebal setelah tabel JANGAN ditelan jadi sel tabel
const afterTable = f("| a | b |\n|---|---|\n| 1 | 2 |\n\n**Kode COBOL**\n```cobol\nX.\n```");
assert.ok(afterTable.includes("*Kode COBOL*"), afterTable);
assert.ok(!afterTable.includes("Kode COBOL* |") && !afterTable.includes("| *Kode"), afterTable);
// 10. <think> dibuang, API key di-scrub
assert.ok(!f("<think>rahasia</think>Halo").includes("rahasia"));
assert.ok(f("key sk-abcdefghij1234567890abcd").includes("[REDACTED_API_KEY]"));

// 11. REGRESI placeholder bocor §§§ (bug tabel integral 2026-11-09):
//     output lapisan lama yang sel tabelnya sudah jadi placeholder mentah.
const leakedFence = f("Siap! Ini tabelnya:\n\n```\nNo | Fungsi §§§CLARYNINLINECODE0§§§ | Hasil Integral\n---+---+---\n1 | §§§CLARYNINLINECODE2§§§ (konstanta) | §§§CLARYNINLINECODE3§§§\n```");
assert.ok(!leakedFence.includes("CLARYN") && !leakedFence.includes("§§§") && !leakedFence.includes("\u0000"), "placeholder bocor di fence: " + leakedFence);
assert.ok(leakedFence.includes("(konstanta)"), "teks sel lain harus tetap ada: " + leakedFence);
const leakedTable = f("| No | Fungsi | Hasil |\n|---|---|---|\n| 1 | §§§CLARYNINLINECODE0§§§ | §§§CLARYNINLINECODE1§§§ |\n| 2 | x^2 | §§§CLARYNCODEBLOCK5§§§ |");
assert.ok(!leakedTable.includes("CLARYN") && !leakedTable.includes("§§§"), "placeholder bocor di tabel: " + leakedTable);
assert.ok(leakedTable.includes("x²"), "rumus lain di tabel harus tetap terformat: " + leakedTable);
// Placeholder internal waFormat sendiri yang bocor (simulasi token terpotong)
assert.ok(!f("hasil \u0000CLARYNINLINE7\u0000 selesai").includes("CLARYN"));
assert.ok(!f("teks §§§CLARYNCODEBLOCK9§§§ akhir").includes("§§§"));
// 12. Tabel integral dengan inline code di sel -> Unicode, tanpa backtick di sel
const tIntegral = f("| No | Fungsi | Hasil Integral |\n|---|---|---|\n| 1 | `x^2` | `∫ x dx` |\n| 2 | `e^x` | `e^x` |");
assert.ok(tIntegral.includes("x²"), "x^2 harus jadi x²: " + tIntegral);
assert.ok(tIntegral.includes("∫ x dx"), "∫ harus muncul: " + tIntegral);
assert.ok(tIntegral.includes("eˣ"), "e^x harus jadi eˣ: " + tIntegral);
assert.ok(!tIntegral.includes("CLARYN") && !tIntegral.includes("§§§"), tIntegral);
assert.ok(tIntegral.split("\n").filter((l) => !l.startsWith("```")).every((l) => !l.includes("`")), "backtick sisa di sel tabel: " + tIntegral);
// 13. Idempotency untuk semua kasus placeholder di atas
assert.equal(f(f(leakedFence)), f(leakedFence));
assert.equal(f(f(leakedTable)), f(leakedTable));
assert.equal(f(f(tIntegral)), f(tIntegral));
// 14. Split: tidak ada chunk yang membelah inline code / fence / placeholder
const longCode = "`ini adalah kode inline yang sangat panjang sekali dengan banyak sekali spasi di dalamnya biar titik potong jatuh di tengah-tengah span kode ini ya teman-teman sekalian`";
const longText = "Pembuka. ".repeat(380) + " Kemudian lihat " + longCode + " lalu penutup. ".repeat(120);
const splitChunks = split(longText);
assert.ok(splitChunks.length > 1, "harus ter-split");
assert.ok(splitChunks.every((c) => !c.includes("CLARYN") && !c.includes("§§§") && !c.includes("\u0000")), "chunk bocor placeholder");
assert.ok(splitChunks.every((c) => ((c.match(/```/g) || []).length % 2) === 0), "chunk fence ganjil");
const unbalancedInline = (chunk) => { let n = 0, inF = false; for (const ln of chunk.split("\n")) { if (/^\s*```/.test(ln)) { inF = !inF; continue; } if (inF) continue; n += (ln.match(/`/g) || []).length; } return n % 2 === 1; };
assert.ok(splitChunks.every((c) => !unbalancedInline(c)), "chunk membelah inline code");
assert.ok(splitChunks.join(" ").includes("kode inline yang sangat panjang"), "isi kode hilang saat split");
// 15. Inline code di prosa biasa TETAP verbatim (bukan di tabel)
assert.ok(f("Jalankan `npm start` dulu").includes("`npm start`"));

console.log("OK: semua tes waFormat lolos 👍");
console.log("--- contoh tabel ---\n" + table);
console.log("--- contoh jawaban ---\n" + f("**Jadwal 2IA13**\nBiaya praktikum Rp 250000\n| Hari | Matkul |\n|---|---|\n| Senin | Struktur Data |"));
