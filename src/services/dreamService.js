/**
 * Claryn Dream Memory Service (Autonomous Subconscious Consolidation Engine)
 * Mengkonsolidasikan memori obrolan secara otonom saat bot sedang IDLE / TIDUR (tidak digunakan).
 * Terinspirasi oleh mekanisme REM sleep manusia: memadatkan ingatan jangka pendek ke jangka panjang,
 * menganalisis sinergi antar-pengguna (Combo User), dan merumuskan aturan auto-improve spesifik per-user.
 */

const {
  isIdle,
  getLastActivityTime,
  getUserProfile,
  getAllUserProfiles,
  updateUserProfile,
  recordUserAdaptiveInsight,
  recordComboInteraction,
  getCombosForUser,
  getGroupTimeline,
  addDreamJournalEntry,
  getDreamJournal,
  getUsersNeedingDream,
  addGlobalInsight,
  normalizeUserId
} = require("../database/memoryManager");
const config = require("../../config");

let isDreaming = false;
let lastDreamTimestamp = 0;
const MIN_DREAM_INTERVAL_MS = 6 * 60 * 1000; // Minimal selang 6 menit antar mimpi otomatis
const IDLE_THRESHOLD_SECONDS = 120; // 2 menit tidak ada aktivitas chat = status idle (siap bermimpi)

/**
 * Heuristic Subconscious Synthesizer (Fallback mandiri jika LLM offline)
 */
function heuristicConsolidateUser(userProfile) {
  const newInsights = [];
  const name = userProfile.name || userProfile.userId;

  // Analisis gaya komunikasi & vibe sosial
  let determinedStyle = userProfile.communicationStyle || "Kasual & Hangat";
  let determinedVibe = userProfile.vibe || "Mahasiswa Santai";

  if (userProfile.preferences.some(p => /singkat|ringkas|padat|to the point/i.test(p))) {
    newInsights.push(`Untuk ${name}: Berikan respon ringkas dan padat, hindari intro yang bertele-tele.`);
    determinedStyle = "To the point & Praktis";
  } else if (userProfile.preferences.some(p => /detail|lengkap|rinci/i.test(p))) {
    newInsights.push(`Untuk ${name}: Jelaskan secara komprehensif langkah demi langkah.`);
    determinedStyle = "Mendalam & Terstruktur";
  } else {
    newInsights.push(`Untuk ${name}: Ajak ngobrol santai layaknya sesama mahasiswi Gunadarma yang akrab, ceplas-ceplos wajar, dan no kaku.`);
  }

  // Analisis kelas
  if (userProfile.class) {
    newInsights.push(`Untuk ${name}: Utamakan referensi jadwal & tugas perkuliahan kelas ${userProfile.class}.`);
  }

  // Analisis humor tongkrongan
  if (userProfile.facts.some(f => /tongkrongan|canda|roast|ledek/i.test(f))) {
    determinedVibe = "Anak Tongkrongan / Asyik & Humoris";
    newInsights.push(`Untuk ${name}: Nyambung dengan candaan santai tongkrongan, jangan pakai bahasa kaku robotik.`);
  }

  // Analisis tools ngoding
  const techFact = userProfile.facts.find(f => /lingkungan|tools|cobol|python|vscode/i.test(f));
  if (techFact) {
    newInsights.push(`Untuk ${name}: Berikan cuplikan kode yang relevan dengan ${techFact}.`);
  }

  return {
    summary: userProfile.longTermSummary || `${name} adalah mahasiswa aktif Gunadarma yang memiliki pembawaan ${determinedVibe.toLowerCase()}. Berinteraksi secara ${determinedStyle.toLowerCase()} dengan Claryn seputar perkuliahan dan obrolan tongkrongan.`,
    communicationStyle: determinedStyle,
    vibe: determinedVibe,
    newAdaptiveInsights: newInsights,
    extractedFacts: []
  };
}

/**
 * Menjalankan satu siklus Dream Memory
 */
async function runDreamCycle(options = {}) {
  const isManual = Boolean(options.manual);
  const targetSender = options.senderNumber ? normalizeUserId(options.senderNumber) : null;

  if (isDreaming) {
    return {
      status: "busy",
      message: "Claryn sedang berada di dalam siklus mimpi saat ini."
    };
  }

  isDreaming = true;
  const startTime = Date.now();
  console.log(`\n🌙 [DREAM MEMORY] Claryn memasuki Dream Cycle (${isManual ? "Manual Trigger" : "Autonomous Idle Consolidation"})...`);

  // Target user yang akan dikonsolidasikan
  let targetUserIds = getUsersNeedingDream(isManual ? 0 : 2 * 60 * 1000);

  // Jika dipanggil manual untuk user tertentu, pastikan user tersebut masuk dalam antrean
  if (targetSender && !targetUserIds.includes(targetSender)) {
    targetUserIds.push(targetSender);
  }

  // Jika tidak ada user spesifik tapi dipanggil manual, ambil user yang paling aktif
  if (targetUserIds.length === 0 && isManual) {
    const allProfiles = getAllUserProfiles();
    const sorted = Object.values(allProfiles).sort((a, b) => (b.lastSeen || 0) - (a.lastSeen || 0));
    if (sorted.length > 0) {
      targetUserIds.push(sorted[0].userId);
    }
  }

  const consolidatedUsers = [];
  const generatedInsights = [];
  const combosDiscovered = [];

  // Mengimpor sendChatRequest secara dinamis untuk mencegah circular dependency
  let sendChatRequest = null;
  try {
    const aiService = require("./aiService");
    sendChatRequest = aiService.sendChatRequest;
  } catch (err) {
    console.warn("[DREAM MEMORY] Warning import aiService:", err.message);
  }

  for (const userId of targetUserIds.slice(0, 4)) {
    try {
      const profile = getUserProfile(userId);
      const userName = profile.name || userId;

      let dreamResult = null;

      if (typeof sendChatRequest === "function") {
        const dreamPrompt = `
Kamu adalah modul bawah sadar (Subconscious Dream Consolidation Engine) dari Claryn AI.
Saat ini Claryn sedang berada dalam fase IDLE / TIDUR untuk mengkonsolidasikan memori jangka panjang (Long-Term Memory) dan memperbarui aturan adaptif khusus untuk pengguna ini.

DATA PENGGUNA SAAT INI:
- Nama / ID: ${userName} (${profile.userId})
- Kelas: ${profile.class || "Belum ditentukan"}
- Peran: ${profile.role || "User"}
- Gaya Komunikasi Saat Ini: ${profile.communicationStyle || "Kasual & Hangat"}
- Vibe / Karakter di Grup: ${profile.vibe || "Mahasiswa Santai"}
- Julukan / Nicknames: ${JSON.stringify(profile.nicknames || [])}
- Total Interaksi: ${profile.interactionCount || 0}
- Fakta yang tersimpan: ${JSON.stringify(profile.facts)}
- Preferensi yang tersimpan: ${JSON.stringify(profile.preferences)}
- Koreksi masa lalu: ${JSON.stringify(profile.corrections)}
- Aturan Adaptif yang sudah ada: ${JSON.stringify(profile.adaptiveInsights)}
- Ringkasan Jangka Panjang Sebelumnya: "${profile.longTermSummary || ""}"
- Topik yang pernah dibahas: ${JSON.stringify(profile.topicsDiscussed)}

TUGAS REFLEKSI MIMPI (HUMAN-LIKE GROUP ADAPTATION):
1. Perbarui ringkasan jangka panjang (longTermSummary) menjadi narasi hidup 1-2 paragraf tentang profil, minat belajar, gaya bergaul di tongkrongan grup, dan dinamika perkuliahannya di Gunadarma.
2. Tentukan 'communicationStyle' terbaik saat Claryn ngobrol dengannya di grup WhatsApp (contoh: "Kasual ceplas-ceplos & suka candaan tongkrongan", "Sopan, hangat & suportif", "Praktis to the point").
3. Tentukan 'vibe' kepribadiannya di tongkrongan (contoh: "Anak Tongkrongan Asyik & Humoris", "Mahasiswa Santun & Rajin", "Rekan Ngoding Ambis").
4. Rumuskan 1-2 aturan adaptif baru (adaptiveInsights) spesifik agar Claryn berinteraksi dengannya 100% like human nyata (contoh: "Untuk ${userName}: balas candaannya dengan gaya santai luwes tanpa kartu formal", "Untuk ${userName}: jika mengeluh tugas, berikan hiburan dan semangat hangat").
5. Ekstrak fakta implisit baru jika ada.
6. Identifikasi sinergi / relasi dengan pengguna lain jika ada (misal teman sekelompok 6 COBOL seperti Levin, Dimas, Bernadeth, teman ngobrol akrab).

Balas HANYA dalam format JSON valid tanpa markdown atau kutipan kode:
{
  "longTermSummary": "...",
  "communicationStyle": "...",
  "vibe": "...",
  "newAdaptiveInsights": ["..."],
  "newFacts": ["..."],
  "comboNotes": "..."
}
`.trim();

        try {
          const timeoutPromise = new Promise((_, reject) =>
            setTimeout(() => reject(new Error("Dream AI Timeout")), 20000)
          );

          const aiPromise = sendChatRequest([
            { role: "system", content: "Kamu adalah modul bawah sadar Claryn AI. Kembalikan HANYA JSON valid." },
            { role: "user", content: dreamPrompt }
          ]);

          const aiResponse = await Promise.race([aiPromise, timeoutPromise]);
          const rawContent = aiResponse.choices?.[0]?.message?.content || "";
          const cleanJson = rawContent.replace(/```json\s*/gi, "").replace(/```/g, "").trim();
          dreamResult = JSON.parse(cleanJson);
        } catch (eAi) {
          console.warn(`[DREAM MEMORY] AI consolidation gagal untuk ${userId}: ${eAi.message}. Menggunakan heuristic.`);
          dreamResult = heuristicConsolidateUser(profile);
        }
      } else {
        dreamResult = heuristicConsolidateUser(profile);
      }

      // Terapkan hasil konsolidasi mimpi ke profil user
      if (dreamResult) {
        if (dreamResult.longTermSummary) {
          updateUserProfile(userId, { longTermSummary: dreamResult.longTermSummary });
        }
        if (dreamResult.communicationStyle) {
          updateUserProfile(userId, { communicationStyle: dreamResult.communicationStyle });
        }
        if (dreamResult.vibe) {
          updateUserProfile(userId, { vibe: dreamResult.vibe });
        }

        if (Array.isArray(dreamResult.newAdaptiveInsights)) {
          for (const ins of dreamResult.newAdaptiveInsights) {
            if (ins && typeof ins === "string") {
              recordUserAdaptiveInsight(userId, ins);
              generatedInsights.push(`[${userName}] ${ins}`);
            }
          }
        }

        if (Array.isArray(dreamResult.newFacts)) {
          for (const fact of dreamResult.newFacts) {
            if (fact && typeof fact === "string") {
              profile.facts.push(fact);
            }
          }
        }

        // Tandai timestamp mimpi
        updateUserProfile(userId, { dreamedAt: Date.now() });
        consolidatedUsers.push(userName);
      }

    } catch (errUser) {
      console.error(`[DREAM MEMORY] Error saat mengkonsolidasikan user ${userId}:`, errUser.message);
    }
  }

  // Evaluasi Combo User dari Timeline Obrolan Grup Terkini
  try {
    const allProfiles = getAllUserProfiles();
    const userKeys = Object.keys(allProfiles);

    // Deteksi hubungan kelompok khusus untuk Owner Musa Abdul (Kelompok 6 COBOL)
    const ownerNum = normalizeUserId(config.ownerNumber);
    if (userKeys.includes(ownerNum)) {
      recordComboInteraction(ownerNum, "Levin", {
        relationship: "Rekan satu tim KELOMPOK 6 mata kuliah Algoritma & Pemrograman 3 (COBOL)",
        notes: "Musa dan Levin sering berkolaborasi menyelesaikan tugas dan praktikum pemrograman 2IA13."
      });
      recordComboInteraction(ownerNum, "Dimas", {
        relationship: "Rekan satu tim KELOMPOK 6 mata kuliah Algoritma & Pemrograman 3 (COBOL)",
        notes: "Musa dan Dimas satu tim di proyek perkuliahan AP3."
      });
      combosDiscovered.push("Musa ↔ Levin & Dimas (Kelompok 6 AP3)");
    }
  } catch (errCombo) {
    console.warn("[DREAM MEMORY] Error combo discovery:", errCombo.message);
  }

  const timeTaken = Date.now() - startTime;
  lastDreamTimestamp = Date.now();
  isDreaming = false;

  const dreamTitle = `Konsolidasi Bawah Sadar ${consolidatedUsers.length > 0 ? consolidatedUsers.join(", ") : "Memori Universal"}`;
  const dreamSummary = `Claryn telah merefleksikan ${consolidatedUsers.length} memori pengguna, memperkokoh ringkasan jangka panjang, menemukan ${combosDiscovered.length} sinergi combo user, dan melahirkan ${generatedInsights.length} aturan adaptif baru.`;

  const dreamEntry = addDreamJournalEntry({
    title: dreamTitle,
    usersConsolidated: consolidatedUsers,
    summary: dreamSummary,
    newInsights: generatedInsights,
    combosFound: combosDiscovered,
    source: isManual ? "manual_command" : "autonomous_idle"
  });

  console.log(`✨ [DREAM MEMORY] Selesai dalam ${timeTaken} ms! Judul: "${dreamTitle}"`);
  console.log(`   ⭔ Pengguna terkonsolidasi : ${consolidatedUsers.join(", ") || "None"}`);
  console.log(`   ⭔ Aturan adaptif baru    : ${generatedInsights.length}`);
  console.log(`   ⭔ Combo sinergi terdeteksi: ${combosDiscovered.join("; ") || "None"}\n`);

  return {
    status: "success",
    title: dreamTitle,
    summary: dreamSummary,
    usersConsolidated: consolidatedUsers,
    newInsights: generatedInsights,
    combosDiscovered,
    timeTakenMs: timeTaken,
    journalEntry: dreamEntry
  };
}

let dreamIntervalTimer = null;

/**
 * Menjalankan background service otomatis yang memicu Dream Memory saat bot idle
 */
function startDreamService(sock) {
  if (dreamIntervalTimer) clearInterval(dreamIntervalTimer);
  console.log("🌙 [DREAM MEMORY] Background Autonomous Dream Service diinisialisasi...");

  // Interval pengecekan setiap 60 detik
  dreamIntervalTimer = setInterval(async () => {
    try {
      // 1. Cek apakah sedang dalam siklus mimpi
      if (isDreaming) return;

      // 2. Cek apakah bot sedang IDLE (tidak ada pesan masuk/keluar selama batas waktu)
      if (!isIdle(IDLE_THRESHOLD_SECONDS)) return;

      // 3. Cek selang waktu minimal antar mimpi
      const now = Date.now();
      if (now - lastDreamTimestamp < MIN_DREAM_INTERVAL_MS) return;

      // 4. Cek apakah ada pengguna yang butuh dikonsolidasikan
      const usersToDream = getUsersNeedingDream();
      if (usersToDream.length === 0) return;

      // Jalankan siklus mimpi secara otonom di background
      await runDreamCycle({ manual: false });
    } catch (err) {
      console.error("❌ [DREAM SERVICE ERROR]:", err.message);
      isDreaming = false;
    }
  }, 60 * 1000);
}

module.exports = {
  startDreamService,
  runDreamCycle,
  isDreaming: () => isDreaming,
  getLastDreamTime: () => lastDreamTimestamp
};
