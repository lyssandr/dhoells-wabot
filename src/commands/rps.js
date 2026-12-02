const fs = require("fs");
const path = require("path");
const config = require("../../config");
const { sendInteractiveButtons, createListButton } = require("../utils/buttonHelper");

// RPS resmi S1 Informatika semester 3 (portal rps.gunadarma.ac.id).
// Satu RPS berlaku untuk semua kelas paralel (2IA13, 2IA14, 2IA15)
// karena RPS ditetapkan per mata kuliah, bukan per kelas.
// File PDF ada di MATKUL/RPS/ (diunduh 2026-11-20).
const RPS_DIR = path.join(__dirname, "../../MATKUL/RPS");

const RPS_LIST = [
  { n: 1, kode: "IT045203", nama: "Algoritma dan Pemrograman 3", file: "RPS_Algoritma_dan_Pemrograman_3_IT045203.pdf", kunci: ["ap3", "algoritma", "alpro", "pemrograman 3"] },
  { n: 2, kode: "AK045238", nama: "Informatika Kesehatan", file: "RPS_Informatika_Kesehatan_AK045238.pdf", kunci: ["inforkes", "kesehatan"] },
  { n: 3, kode: "PB045202", nama: "Legal Aspek Produk TI & Komunikasi", file: "RPS_Legal_Aspek_Produk_TI_PB045202.pdf", kunci: ["legal", "hak cipta"] },
  { n: 4, kode: "IT045219", nama: "Organisasi Sistem Komputer", file: "RPS_Organisasi_Sistem_Komputer_IT045219.pdf", kunci: ["osk", "organisasi"] },
  { n: 5, kode: "IT045229", nama: "Struktur Data", file: "RPS_Struktur_Data_IT045229.pdf", kunci: ["strukdat", "struktur data"] },
  { n: 6, kode: "IT045243", nama: "Pengantar Sains Data", file: "RPS_Pengantar_Sains_Data_IT045243.pdf", kunci: ["sains", "sains data", "psd"] },
  { n: 7, kode: "IT045215", nama: "Matematika Informatika 3", file: "RPS_Matematika_Informatika_3_IT045215.pdf", kunci: ["matin", "matin 3", "matematika informatika"] },
  { n: 8, kode: "IT045217", nama: "Matematika Lanjut 1", file: "RPS_Matematika_Lanjut_1_IT045217.pdf", kunci: ["matlan", "matlan 1", "matematika lanjut"] },
  { n: 9, kode: "IT045227", nama: "Statistika 1", file: "RPS_Statistika_1_IT045227.pdf", kunci: ["statistika", "stat"] },
  { n: 10, kode: "IT000203", nama: "Komputasi Big Data", file: "RPS_Komputasi_Big_Data_IT000203.pdf", kunci: ["big data", "bigdata"] }
];

function cariRps(q) {
  const s = String(q || "").trim().toLowerCase();
  if (!s) return null;
  const num = parseInt(s, 10);
  if (!isNaN(num)) return RPS_LIST.find((x) => x.n === num) || null;
  return RPS_LIST.find((x) =>
    x.kode.toLowerCase() === s ||
    x.nama.toLowerCase().includes(s) ||
    x.kunci.some((k) => s.includes(k) || k.includes(s))
  ) || null;
}

async function kirimDaftar(sock, from, m) {
  const daftar = RPS_LIST.map((x) => `${x.n}. *${x.nama}* (${x.kode})`).join("\n");
  const rows = RPS_LIST.map((x) => ({
    header: `📄 ${x.kode}`,
    title: x.nama,
    description: "RPS resmi Gunadarma • ketik .rps " + x.n + " untuk file PDF",
    id: `${config.prefix}rps ${x.n}`
  }));

  await sendInteractiveButtons(sock, from, {
    title: "📚 RPS KULIAH",
    text: `*RPS Semester 3 — S1 Informatika*\nRencana Pembelajaran Semester resmi dari portal rps.gunadarma.ac.id. Berlaku untuk semua kelas paralel (2IA13, 2IA14, 2IA15).\n\n${daftar}\n\nPilih dari daftar di bawah, atau ketik langsung:\n• *.rps 1* sampai *.rps 10*\n• *.rps ap3* / *.rps strukdat* / *.rps sains* dll.`,
    footer: config.footer || "Claryn AI • Virtual Assistant 2026",
    buttons: [createListButton("📋 PILIH RPS", [{ title: "📚 RPS Semester 3 — S1 Informatika", rows }])],
    quoted: m
  });
}

module.exports = {
  name: "rps",
  aliases: ["kuliah", "rpskuliah"],
  description: "RPS Semester 3 S1 Informatika — daftar & kirim file PDF resmi Gunadarma",
  execute: async ({ sock, from, m, text }) => {
    const q = String(text || "").trim();
    if (!q) {
      await kirimDaftar(sock, from, m);
      return;
    }

    const item = cariRps(q);
    if (!item) {
      await sock.sendMessage(from, {
        text: `⚠️ RPS "${q}" nggak ketemu, kak.\n\nKetik *.rps* untuk lihat daftar 10 matkul semester 3, atau coba kata kunci lain (mis. *.rps ap3*, *.rps osk*, *.rps sains*).`
      }, { quoted: m });
      return;
    }

    const filePath = path.join(RPS_DIR, item.file);
    if (!fs.existsSync(filePath)) {
      await sock.sendMessage(from, {
        text: `⚠️ File RPS *${item.nama}* belum tersedia di bot, kak. Coba lagi nanti ya.`
      }, { quoted: m });
      return;
    }

    const buf = fs.readFileSync(filePath);
    await sock.sendMessage(from, {
      document: buf,
      mimetype: "application/pdf",
      fileName: item.file,
      caption: `📚 *RPS — ${item.nama}*\nKode: ${item.kode} • Semester 3 • S1 Informatika\nSumber: portal resmi rps.gunadarma.ac.id\nBerlaku untuk semua kelas paralel (2IA13, 2IA14, 2IA15).`
    }, { quoted: m });
  }
};
