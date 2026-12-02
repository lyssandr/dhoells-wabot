module.exports = {
  botName: "CLARYN",
  botNumber: "62895322998302",
  ownerNumber: "6285975216127",
  // OWNER ONLY — hanya nomor Musa, dalam semua format penulisannya.
  // JANGAN tambah nomor lain ke sini (termasuk nomor bot!). Status owner
  // ditentukan oleh src/utils/ownerGate.js, bukan daftar ini.
  owners: [
    "6285975216127",
    "085975216127",
    "85975216127",
    "143362233520260"
  ],
  ownerLid: "143362233520260",
  ownerName: "Musa Abdul",
  prefix: ".",
  timezone: "Asia/Jakarta",
  sessionName: "session",
  footer: "✨ Claryn AI • Virtual Assistant 2026 ✨",
  version: "1.0.0",
  ai: {
    baseUrl: "http://127.0.0.1:20131/v1", // diubah 2026-11-19: GLM LANGSUNG via ZCode gateway lokal, tanpa 9Router (1,3 dtk vs 6,1 dtk lewat 9Router)
    apiKey: "", // gateway lokal tidak butuh auth; placeholder saja
    model: "glm-5.3-flash:max", // primer langsung; Agnes jadi cadangan di bawah
    maxTokens: 4000, // dinaikkan 2026-11-09: jawaban detail tidak kepotong di tengah
    providers: [
      {
        id: "agnes-direct",
        name: "Agnes Direct 3.0 Flash (Cadangan)",
        baseUrl: "https://apihub.agnes-ai.com/v1",
        apiKey: require("fs").readFileSync("/home/agentuser/.agnes-key", "utf8").trim(), // token akun raka.sudrajat22-agnes, file mode 600
        model: "agnes-3.0-flash",
        isActive: true // cadangan kalau GLM langsung gagal (mis. kuota siang habis / 1113)
      },
      {
        id: "9router-glm",
        name: "9Router VPS GLM 5.3 Flash Low (Cadangan)",
        baseUrl: "http://127.0.0.1:20128/v1",
        apiKey: process.env.BOTWA_API_KEY_9ROUTER_GLM || "",
        model: "zc/glm-5.3-flash:low",
        isActive: false // dinonaktifkan 2026-11-19: GLM kini langsung via gateway 20131, tanpa 9Router
      },
      {
        id: "bridge-high",
        name: "Bridge Antigravity Gemini 3.8 Flash High (Langsung, Cepat)",
        baseUrl: "http://127.0.0.1:20141/v1",
        apiKey: process.env.BOTWA_API_KEY_BRIDGE_HIGH || "",
        model: "gemini-3.8-flash-high",
        isActive: false // dinonaktifkan 2026-11-15: bridge PAUSED perintah user; aktifkan lagi kalau bridge hidup
      }
    ]
  },
  play2: {
    clipSec: 0, // 0 = lagu penuh di kartu; isi detik kalau mau dipotong
    kbps: 0, // 0 = otomatis; isi angka kalau kartu gagal terkirim karena terlalu besar
    maxKB: 640, // batas ukuran audio di kartu (KB)
    fallbackAudio: true, // true = kirim juga audio biasa setelah kartu (pemutar native WA — jaminan lagu bisa diputar walau WebView kartu rich di HP memblokir audio)
    textDelay: 1.2 // detik, perkiraan lama audio sampai terbuka (mode teks)
  },
  tempmail: {
    baseUrl: process.env.TEMPMAIL_BASE_URL || "https://inbox.googie.web.id",
    apiKey: process.env.TEMPMAIL_API_KEY || ""
  }
};
