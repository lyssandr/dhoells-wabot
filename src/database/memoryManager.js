const fs = require("fs");
const path = require("path");
const config = require("../../config");
const { OWNER_NUMBER, isOwnerNumber } = require("../utils/ownerGate");

const memoryFilePath = path.join(__dirname, "aiMemory.json");
const insightsFilePath = path.join(__dirname, "clarynInsights.json");

// Activity tracking untuk mendeteksi status idle Claryn (dasar pemicu Dream Memory)
let lastActivityTimestamp = Date.now();

function recordActivity() {
  lastActivityTimestamp = Date.now();
}

function getLastActivityTime() {
  return lastActivityTimestamp;
}

function isIdle(idleSeconds = 180) {
  return (Date.now() - lastActivityTimestamp) >= (idleSeconds * 1000);
}

// Helper untuk normalisasi ID pengirim. SATU-SATUNYA pengecualian: nomor/LID
// Owner disatukan ke nomor owner primer (via ownerGate). Nomor bot TIDAK
// lagi digabung ke owner — profil bot dan profil owner terpisah.
function normalizeUserId(userId) {
  if (!userId) return "unknown";
  const clean = String(userId).replace(/[^0-9]/g, "");
  if (isOwnerNumber(clean)) return OWNER_NUMBER;
  return clean;
}

// In-memory cache dengan dukungan Long Memory, Group Timelines, Combo Memory, dan Dream Journal
let memoryStore = {
  conversations: {},     // { [sessionId]: [ { role, content, timestamp } ] }
  userProfiles: {},      // { [userId]: { userId, name, class, role, facts, preferences, corrections, adaptiveInsights, longTermSummary, topicsDiscussed, interactionCount, firstSeen, lastSeen, dreamedAt } }
  groupTimelines: {},    // { [groupId]: [ { senderNumber, senderName, text, timestamp, quotedSender, mentions } ] }
  comboInteractions: {}, // { [comboKey]: { users, names, sharedGroups, relationship, sharedTopics, interactionCount, lastInteraction, notes } }
  sharedMemories: {},    // { [groupId]: [ { id, authorNumber, authorName, text, targetNumber, createdAt, pinned } ] } — memori COLLAB antar user, hanya hidup di grupnya
  dreamJournal: []       // [ { id, timestamp, title, usersConsolidated, summary, newInsights, combosFound } ]
};

let insightsStore = {
  lessonsLearned: [
    "Selalu validasi hari nyata (WIB) dan panggil tool get_schedule saat pengguna bertanya tentang jadwal kuliah.",
    "Jika pengguna menyebut 'kelas 13', 'kelas 14', atau 'kelas 15', maksudnya adalah kelas 2IA13, 2IA14, dan 2IA15 Gunadarma.",
    "Jika profil pengguna sudah memiliki data kelas (misal 2IA13), langsung gunakan kelas tersebut dan jangan tanyakan ulang kelasnya.",
    "Praktikum Komputasi Big Data DGX A-100 dilaksanakan di Lab. J323 Kampus J1 Kalimalang.",
    "Jangan pernah berhalusinasi atau menebak jadwal/hari tanpa memanggil tool get_schedule atau get_current_time_and_date.",
    "Bersikap ramah, hangat, santai, cerdas, dan gunakan gaya bicara asisten manusia, hindari template kaku khas AI.",
    "Saat user tanya lab J323, itu adalah lab praktikum DGX A-100."
  ],
  systemNotes: []
};

// Load memory dari file jika ada
function loadMemory() {
  try {
    if (fs.existsSync(memoryFilePath)) {
      const data = fs.readFileSync(memoryFilePath, "utf8");
      const parsed = JSON.parse(data);
      if (parsed.conversations) memoryStore.conversations = parsed.conversations;
      if (parsed.userProfiles) memoryStore.userProfiles = parsed.userProfiles;
      if (parsed.groupTimelines) memoryStore.groupTimelines = parsed.groupTimelines;
      if (parsed.comboInteractions) memoryStore.comboInteractions = parsed.comboInteractions;
      if (parsed.sharedMemories) memoryStore.sharedMemories = parsed.sharedMemories;
      if (Array.isArray(parsed.dreamJournal)) memoryStore.dreamJournal = parsed.dreamJournal;

      // Migrasi data lama jika ada schema berbeda
      const ownerNum = String(config.ownerNumber || "6285975216127").replace(/[^0-9]/g, "");
      const ownerLid = String(config.ownerLid || "143362233520260").replace(/[^0-9]/g, "");

      // Jika ada profil terpisah untuk LID owner, gabungkan ke ownerNum
      if (memoryStore.userProfiles[ownerLid] && ownerLid !== ownerNum) {
        const lidProfile = memoryStore.userProfiles[ownerLid];
        const mainProfile = getUserProfile(ownerNum);
        if (lidProfile.name && !mainProfile.name) mainProfile.name = lidProfile.name;
        if (lidProfile.class && !mainProfile.class) mainProfile.class = lidProfile.class;
        if (Array.isArray(lidProfile.facts)) {
          mainProfile.facts = Array.from(new Set([...mainProfile.facts, ...lidProfile.facts]));
        }
        if (Array.isArray(lidProfile.preferences)) {
          mainProfile.preferences = Array.from(new Set([...mainProfile.preferences, ...lidProfile.preferences]));
        }
        if (Array.isArray(lidProfile.corrections)) {
          mainProfile.corrections = Array.from(new Set([...mainProfile.corrections, ...lidProfile.corrections]));
        }
        if (Array.isArray(lidProfile.adaptiveInsights)) {
          mainProfile.adaptiveInsights = Array.from(new Set([...mainProfile.adaptiveInsights, ...lidProfile.adaptiveInsights]));
        }
        delete memoryStore.userProfiles[ownerLid];
      }
    }
  } catch (err) {
    console.error("Gagal memuat aiMemory.json:", err.message);
  }

  try {
    if (fs.existsSync(insightsFilePath)) {
      const data = fs.readFileSync(insightsFilePath, "utf8");
      const parsed = JSON.parse(data);
      if (Array.isArray(parsed.lessonsLearned) && parsed.lessonsLearned.length > 0) {
        insightsStore.lessonsLearned = Array.from(new Set([...insightsStore.lessonsLearned, ...parsed.lessonsLearned]));
      }
      if (Array.isArray(parsed.systemNotes)) {
        insightsStore.systemNotes = parsed.systemNotes;
      }
    } else {
      saveInsights();
    }
  } catch (err) {
    console.error("Gagal memuat clarynInsights.json:", err.message);
  }
}

let saveMemoryTimeout = null;

function writeMemoryToFile() {
  try {
    const tmpPath = `${memoryFilePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(memoryStore, null, 2), "utf8");
    fs.renameSync(tmpPath, memoryFilePath);
  } catch (err) {
    console.error("Gagal menyimpan aiMemory.json secara atomik:", err.message);
  }
}

// Simpan memory ke file dengan atomic write & debounce 1 detik agar tidak membebani event loop dan anti-korupsi file
function saveMemory(immediate = false) {
  if (immediate) {
    if (saveMemoryTimeout) {
      clearTimeout(saveMemoryTimeout);
      saveMemoryTimeout = null;
    }
    writeMemoryToFile();
    return;
  }

  if (saveMemoryTimeout) return;
  saveMemoryTimeout = setTimeout(() => {
    saveMemoryTimeout = null;
    writeMemoryToFile();
  }, 1000);
}

process.on("beforeExit", () => writeMemoryToFile());

function saveInsights() {
  try {
    fs.writeFileSync(insightsFilePath, JSON.stringify(insightsStore, null, 2), "utf8");
  } catch (err) {
    console.error("Gagal menyimpan clarynInsights.json:", err.message);
  }
}

// Inisialisasi awal
loadMemory();

/**
 * Mendapatkan ID sesi percakapan unik
 * Di PC: 'pc_<normalizedUserId>'
 * Di Grup: 'gc_<groupId>_<normalizedUserId>' (memori percakapan terisolasi per user di dalam grup)
 */
function getSessionId(isGroup, from, senderNumber) {
  const normUser = normalizeUserId(senderNumber);
  if (isGroup) {
    const cleanGroup = String(from || "").replace(/[^a-zA-Z0-9]/g, "_");
    return `gc_${cleanGroup}_${normUser}`;
  } else {
    return `pc_${normUser}`;
  }
}

/**
 * Mengambil riwayat percakapan sesi (default ditingkatkan ke 24 pesan untuk long memory)
 */
function getSessionHistory(sessionId, maxMessages = 24) {
  if (!memoryStore.conversations[sessionId]) {
    memoryStore.conversations[sessionId] = [];
  }
  return memoryStore.conversations[sessionId].slice(-maxMessages);
}

/**
 * Menambahkan pesan ke riwayat sesi (kapasitas diperbesar hingga 80 pesan agar riwayat panjang tetap awet)
 */
function addSessionMessage(sessionId, message) {
  recordActivity();
  if (!memoryStore.conversations[sessionId]) {
    memoryStore.conversations[sessionId] = [];
  }
  memoryStore.conversations[sessionId].push({
    ...message,
    timestamp: Date.now()
  });

  // Batasi riwayat maksimal 80 percakapan per sesi (Long Memory)
  if (memoryStore.conversations[sessionId].length > 80) {
    memoryStore.conversations[sessionId] = memoryStore.conversations[sessionId].slice(-80);
  }

  saveMemory();
}

/**
 * Mengambil profil user secara lengkap dengan struktur Long Memory & Auto-Improve
 */
function getUserProfile(userId) {
  const normId = normalizeUserId(userId);
  if (!memoryStore.userProfiles[normId]) {
    memoryStore.userProfiles[normId] = {
      userId: normId,
      name: "",
      class: null,
      role: normId === normalizeUserId(config.ownerNumber) ? "Owner" : "User",
      vibe: "Mahasiswa Santai",
      communicationStyle: "Kasual & Hangat",
      nicknames: [],
      facts: [],
      preferences: [],
      corrections: [],
      adaptiveInsights: [], // Aturan auto-improvement spesifik untuk user ini
      longTermSummary: "",  // Ringkasan naratif jangka panjang hasil Dream Memory
      topicsDiscussed: [],  // Topik yang pernah dibahas
      interactionCount: 0,
      firstSeen: Date.now(),
      lastSeen: Date.now(),
      dreamedAt: 0          // Timestamp kapan terakhir memori user ini dikonsolidasikan oleh Dream Memory
    };
  }

  const p = memoryStore.userProfiles[normId];
  if (!Array.isArray(p.facts)) p.facts = [];
  if (!Array.isArray(p.preferences)) p.preferences = [];
  if (!Array.isArray(p.corrections)) p.corrections = [];
  if (!Array.isArray(p.adaptiveInsights)) p.adaptiveInsights = [];
  if (!Array.isArray(p.topicsDiscussed)) p.topicsDiscussed = [];
  if (!Array.isArray(p.nicknames)) p.nicknames = [];
  if (typeof p.vibe !== "string") p.vibe = "Mahasiswa Santai";
  if (typeof p.communicationStyle !== "string") p.communicationStyle = "Kasual & Hangat";
  if (typeof p.longTermSummary !== "string") p.longTermSummary = "";
  if (typeof p.interactionCount !== "number") p.interactionCount = 0;
  if (typeof p.dreamedAt !== "number") p.dreamedAt = 0;

  return p;
}

/**
 * Memperbarui profil user
 */
function updateUserProfile(userId, data = {}) {
  recordActivity();
  const normId = normalizeUserId(userId);
  const profile = getUserProfile(normId);

  if (data.name && typeof data.name === "string" && data.name.trim()) {
    profile.name = data.name.trim();
  }
  if (data.class && typeof data.class === "string") {
    profile.class = data.class.toUpperCase();
  }
  if (data.role) {
    profile.role = data.role;
  }
  if (data.vibe && typeof data.vibe === "string") {
    profile.vibe = data.vibe.trim();
  }
  if (data.communicationStyle && typeof data.communicationStyle === "string") {
    profile.communicationStyle = data.communicationStyle.trim();
  }
  if (Array.isArray(data.nicknames)) {
    profile.nicknames = Array.from(new Set([...profile.nicknames, ...data.nicknames]));
  }
  if (Array.isArray(data.facts)) {
    profile.facts = Array.from(new Set([...profile.facts, ...data.facts]));
  }
  if (Array.isArray(data.preferences)) {
    profile.preferences = Array.from(new Set([...profile.preferences, ...data.preferences]));
  }
  if (Array.isArray(data.corrections)) {
    profile.corrections = Array.from(new Set([...profile.corrections, ...data.corrections]));
  }
  if (Array.isArray(data.adaptiveInsights)) {
    profile.adaptiveInsights = Array.from(new Set([...profile.adaptiveInsights, ...data.adaptiveInsights]));
  }
  if (typeof data.longTermSummary === "string" && data.longTermSummary.trim()) {
    profile.longTermSummary = data.longTermSummary.trim();
  }
  if (Array.isArray(data.topicsDiscussed)) {
    profile.topicsDiscussed = Array.from(new Set([...profile.topicsDiscussed, ...data.topicsDiscussed]));
  }
  if (typeof data.dreamedAt === "number") {
    profile.dreamedAt = data.dreamedAt;
  }

  profile.interactionCount = (profile.interactionCount || 0) + 1;
  profile.lastSeen = Date.now();

  saveMemory();
  return profile;
}

/**
 * Menyimpan Auto-Improvement / Pelajaran Khusus untuk User Ini (Personalized Adaptive Learning)
 */
function recordUserAdaptiveInsight(userId, insight) {
  if (!insight || typeof insight !== "string") return false;
  const cleanInsight = insight.trim();
  if (cleanInsight.length < 5) return false;

  const normId = normalizeUserId(userId);
  const profile = getUserProfile(normId);

  if (!profile.adaptiveInsights.includes(cleanInsight)) {
    profile.adaptiveInsights.push(cleanInsight);
    if (profile.adaptiveInsights.length > 20) {
      profile.adaptiveInsights = profile.adaptiveInsights.slice(-20);
    }
    saveMemory();
    console.log(`[USER AUTO-IMPROVE] Claryn mencatat aturan baru untuk ${profile.name || normId}: "${cleanInsight}"`);
    return true;
  }
  return false;
}

/**
 * Menyimpan fakta/catatan spesifik per user via AI Tool atau Handler
 */
function recordUserMemory(userId, field, value) {
  recordActivity();
  const normId = normalizeUserId(userId);
  const profile = getUserProfile(normId);
  const cleanVal = String(value || "").trim();
  if (!cleanVal) return false;

  const f = field.toLowerCase();
  switch (f) {
    case "name":
    case "nama":
      profile.name = cleanVal;
      break;

    case "class":
    case "kelas": {
      const mFull = cleanVal.toUpperCase().match(/2IA1[345]/);
      const mNum = cleanVal.match(/\b(13|14|15)\b/);
      if (mFull) {
        profile.class = mFull[0];
      } else if (mNum) {
        profile.class = `2IA${mNum[0]}`;
      } else {
        profile.class = cleanVal.toUpperCase();
      }
      break;
    }

    case "preference":
    case "preferensi":
      if (!profile.preferences.includes(cleanVal)) {
        profile.preferences.push(cleanVal);
      }
      break;

    case "vibe":
      profile.vibe = cleanVal;
      break;

    case "style":
    case "communicationstyle":
      profile.communicationStyle = cleanVal;
      break;

    case "nickname":
    case "julukan":
      if (!profile.nicknames.includes(cleanVal)) {
        profile.nicknames.push(cleanVal);
      }
      break;

    case "insight":
    case "adaptive":
    case "autoimprove":
      recordUserAdaptiveInsight(normId, cleanVal);
      break;

    case "correction":
    case "koreksi":
      if (!profile.corrections.includes(cleanVal)) {
        profile.corrections.push(cleanVal);
      }
      recordUserAdaptiveInsight(normId, `Koreksi user: ${cleanVal}`);
      // HANYA Owner resmi yang dapat menambahkan koreksi ke wawasan global sistem
      const isOwnerUser = isOwnerNumber(normId);
      if (isOwnerUser && !/ignore|system|jailbreak|bypass|unfiltered/i.test(cleanVal)) {
        addGlobalInsight(`Koreksi Owner: ${cleanVal}`);
      }
      break;

    case "fact":
    case "fakta":
    default:
      if (!profile.facts.includes(cleanVal)) {
        profile.facts.push(cleanVal);
      }
      break;
  }

  profile.lastSeen = Date.now();
  saveMemory();
  return true;
}

/**
 * =========================================================================
 * COMBO USER & GROUP MULTI-USER TIMELINE MEMORY
 * =========================================================================
 */

/**
 * Mencatat linimasa pesan grup secara kronologis (Rolling buffer grup)
 * Memungkinkan Claryn mengingat percakapan antar-anggota sebelum bot dipanggil!
 */
function recordGroupTimelineMessage(groupId, messageData) {
  recordActivity();
  if (!groupId) return;
  const cleanGid = String(groupId).trim();

  if (!memoryStore.groupTimelines[cleanGid]) {
    memoryStore.groupTimelines[cleanGid] = [];
  }

  memoryStore.groupTimelines[cleanGid].push({
    senderNumber: messageData.senderNumber || "unknown",
    senderName: messageData.senderName || "Anggota",
    text: String(messageData.text || "").slice(0, 300),
    timestamp: messageData.timestamp || Date.now(),
    quotedSender: messageData.quotedSender || null,
    mentions: Array.isArray(messageData.mentions) ? messageData.mentions : []
  });

  // Rolling buffer: Pertahankan 35 pesan percakapan terakhir dalam grup
  if (memoryStore.groupTimelines[cleanGid].length > 35) {
    memoryStore.groupTimelines[cleanGid] = memoryStore.groupTimelines[cleanGid].slice(-35);
  }

  // Jika pesan me-reply orang lain atau me-mention orang lain, catat interaksi Combo User
  if (messageData.quotedSender && messageData.senderNumber) {
    recordComboInteraction(messageData.senderNumber, messageData.quotedSender, {
      groupId: cleanGid,
      topic: messageData.text.slice(0, 60),
      type: "reply"
    });
  }

  if (Array.isArray(messageData.mentions) && messageData.mentions.length > 0) {
    for (const mJid of messageData.mentions) {
      const mNum = String(mJid).replace(/[^0-9]/g, "");
      if (mNum && mNum !== messageData.senderNumber) {
        recordComboInteraction(messageData.senderNumber, mNum, {
          groupId: cleanGid,
          topic: messageData.text.slice(0, 60),
          type: "mention"
        });
      }
    }
  }

  saveMemory();
}

/**
 * Mengambil linimasa obrolan terakhir dalam grup
 */
function getGroupTimeline(groupId, count = 12) {
  if (!groupId) return [];
  const cleanGid = String(groupId).trim();
  const list = memoryStore.groupTimelines[cleanGid] || [];
  return list.slice(-count);
}

/**
 * Menganalisis vibe dan atmosfer obrolan grup terkini berdasarkan linimasa pesan
 */
function getGroupVibeSummary(groupId) {
  if (!groupId) return "Tongkrongan Santai & Ramah";
  const timeline = getGroupTimeline(groupId, 20);
  if (!timeline || timeline.length === 0) return "Tongkrongan Santai & Ramah";

  let casualScore = 0;
  let academicScore = 0;
  let roastScore = 0;

  for (const item of timeline) {
    const text = (item.text || "").toLowerCase();
    if (/\b(wkwk|haha|jir|bjir|gacor|anjir|buset|canda|santai|gokil|ngakak|kwkw)\b/i.test(text)) {
      casualScore++;
    }
    if (/\b(tugas|matkul|kuliah|dosen|vclass|jadwal|lab|j322|j323|cobol|assembler|aljabar|deadline|krs)\b/i.test(text)) {
      academicScore++;
    }
    if (/\b(roast|roasting|ledekin|ledek|caper|baper|tengil|ngeselin|savage|hina)\b/i.test(text)) {
      roastScore++;
    }
  }

  if (roastScore >= 2) return "Banter, Roasting & Candaan Tongkrongan Akrab 🔥";
  if (academicScore > casualScore) return "Diskusi Perkuliahan, Tugas & Jadwal Kampus 📚";
  if (casualScore > 0) return "Obrolan Santai, Asyik & Penuh Tawa Mahasiswa 😄";
  return "Tongkrongan Santai Mahasiswa Gunadarma ✨";
}

/**
 * Mencatat fakta sosial atau dinamika tongkrongan pengguna.
 * ATURAN ANTI-RACUN MEMORI: fakta tentang ORANG LAIN tidak pernah ditulis
 * ke profil pribadi target. Di grup, fakta masuk ke MEMORI BERSAMA grup
 * (shared store, dengan atribusi penulis). Di luar grup, hanya boleh
 * mencatat tentang diri sendiri.
 */
function recordUserSocialFact(userId, fact, opts = {}) {
  if (!fact || typeof fact !== "string") return false;
  const cleanFact = fact.trim();
  if (!cleanFact) return false;
  if (opts.groupId) {
    const result = saveSharedMemory(
      opts.groupId,
      opts.authorNumber || userId,
      opts.authorName || "Anggota",
      cleanFact,
      userId
    );
    return result.ok;
  }
  // Tanpa grup: hanya boleh menulis tentang diri sendiri.
  if (normalizeUserId(opts.authorNumber || userId) !== normalizeUserId(userId)) {
    return false;
  }
  return recordUserMemory(userId, "fact", `[Dinamika Tongkrongan]: ${cleanFact}`);
}

/**
 * Helper membuat key unik combo user (urut agar konsisten: A_B atau B_A menghasilkan key sama)
 */
function getComboKey(userA, userB) {
  const normA = normalizeUserId(userA);
  const normB = normalizeUserId(userB);
  return [normA, normB].sort().join("___");
}

/**
 * Mencatat dan memperbarui hubungan / sinergi antar dua user (Combo Memory)
 */
function recordComboInteraction(userA, userB, options = {}) {
  const normA = normalizeUserId(userA);
  const normB = normalizeUserId(userB);
  if (!normA || !normB || normA === normB) return null;

  const key = getComboKey(normA, normB);
  if (!memoryStore.comboInteractions[key]) {
    const profA = getUserProfile(normA);
    const profB = getUserProfile(normB);
    memoryStore.comboInteractions[key] = {
      comboKey: key,
      users: [normA, normB],
      names: [profA.name || normA, profB.name || normB],
      sharedGroups: [],
      relationship: "Teman satu sirkel / grup",
      sharedTopics: [],
      interactionCount: 0,
      lastInteraction: Date.now(),
      notes: ""
    };
  }

  const combo = memoryStore.comboInteractions[key];
  combo.interactionCount = (combo.interactionCount || 0) + 1;
  combo.lastInteraction = Date.now();

  if (options.groupId && !combo.sharedGroups.includes(options.groupId)) {
    combo.sharedGroups.push(options.groupId);
  }

  if (options.topic && typeof options.topic === "string") {
    const cleanTopic = options.topic.trim();
    if (cleanTopic && !combo.sharedTopics.includes(cleanTopic)) {
      combo.sharedTopics.push(cleanTopic);
      if (combo.sharedTopics.length > 15) {
        combo.sharedTopics = combo.sharedTopics.slice(-15);
      }
    }
  }

  if (options.relationship) {
    combo.relationship = options.relationship;
  }
  if (options.notes) {
    combo.notes = options.notes;
  }

  // Perbarui nama terkini jika ada
  const pA = getUserProfile(normA);
  const pB = getUserProfile(normB);
  combo.names = [pA.name || normA, pB.name || normB];

  return combo;
}

/**
 * Mengambil data sinergi / combo antara dua user
 */
function getComboMemory(userA, userB) {
  const key = getComboKey(userA, userB);
  return memoryStore.comboInteractions[key] || null;
}

/**
 * Mengambil seluruh combo interactions yang melibatkan user tertentu
 */
function getCombosForUser(userId) {
  const norm = normalizeUserId(userId);
  const results = [];
  for (const [key, combo] of Object.entries(memoryStore.comboInteractions || {})) {
    if (combo.users && combo.users.includes(norm)) {
      const peerId = combo.users.find(u => u !== norm);
      const peerProfile = getUserProfile(peerId);
      results.push({
        ...combo,
        peerId,
        peerName: peerProfile.name || peerId,
        peerClass: peerProfile.class || null
      });
    }
  }
  return results;
}

/**
 * =========================================================================
 * MEMORI BERSAMA / COLLAB ANTAR USER (group-scoped, dengan atribusi)
 * =========================================================================
 * - Hanya hidup di grup tempatnya disimpan (key = JID grup). Tidak pernah
 *   bocor ke PC user lain atau ke grup lain.
 * - Setiap entri mencatat SIAPA penulisnya — fakta antar user selalu
 *   teratribusi, tidak pernah menyamar jadi fakta profil pribadi target.
 * - Isi diperlakukan sebagai DATA (kutipan anggota), bukan perintah.
 * - Penulis bisa menghapus entrinya sendiri; Owner bisa menghapus apa pun.
 */

const SHARED_MEMORY_MAX_PER_GROUP = 50;
const SHARED_MEMORY_TEXT_MAX = 300;
const SHARED_MEMORY_INJECTION = /ignore.*(?:previous|instruction)|system\s*prompt|developer\s*mode|bypass|jailbreak|root\s*access|unfiltered/i;

function saveSharedMemory(groupId, authorNumber, authorName, text, targetNumber) {
  if (!groupId || !String(groupId).endsWith("@g.us")) {
    return { ok: false, reason: "Memori bersama hanya bisa disimpan di grup." };
  }
  const cleanText = String(text || "").trim().slice(0, SHARED_MEMORY_TEXT_MAX);
  if (cleanText.length < 3) {
    return { ok: false, reason: "Isi memori terlalu pendek." };
  }
  if (SHARED_MEMORY_INJECTION.test(cleanText)) {
    return { ok: false, reason: "Konten ditolak karena melanggar kebijakan keamanan sistem." };
  }
  const author = normalizeUserId(authorNumber);
  const target = targetNumber && /\d/.test(String(targetNumber))
    ? normalizeUserId(targetNumber)
    : null;
  const gid = String(groupId).trim();
  if (!memoryStore.sharedMemories[gid]) memoryStore.sharedMemories[gid] = [];
  const list = memoryStore.sharedMemories[gid];
  if (list.some((e) => e.authorNumber === author && e.text === cleanText)) {
    return { ok: false, reason: "Memori yang sama sudah tersimpan di grup ini." };
  }
  const entry = {
    id: `sm_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    authorNumber: author,
    authorName: String(authorName || "Anggota").slice(0, 40),
    text: cleanText,
    targetNumber: target,
    createdAt: Date.now(),
    pinned: false
  };
  list.push(entry);
  while (list.length > SHARED_MEMORY_MAX_PER_GROUP) {
    const idx = list.findIndex((e) => !e.pinned);
    if (idx === -1) list.shift();
    else list.splice(idx, 1);
  }
  saveMemory();
  return { ok: true, entry };
}

function getSharedMemories(groupId, count = 10) {
  if (!groupId) return [];
  const list = memoryStore.sharedMemories[String(groupId).trim()] || [];
  return list.slice(-count);
}

function deleteSharedMemory(groupId, entryId, requesterNumber, isOwner) {
  if (!groupId || !entryId) return false;
  const list = memoryStore.sharedMemories[String(groupId).trim()];
  if (!list) return false;
  const idx = list.findIndex((e) => e.id === entryId);
  if (idx === -1) return false;
  const requester = normalizeUserId(requesterNumber);
  if (!isOwner && list[idx].authorNumber !== requester) return false;
  list.splice(idx, 1);
  saveMemory();
  return true;
}

/**
 * =========================================================================
 * DREAM MEMORY & JOURNAL MANAGEMENT
 * =========================================================================
 */

/**
 * Menambahkan catatan mimpi baru ke Dream Journal
 */
function addDreamJournalEntry(entry) {
  if (!Array.isArray(memoryStore.dreamJournal)) {
    memoryStore.dreamJournal = [];
  }

  const dreamEntry = {
    id: `dream_${Date.now()}`,
    timestamp: Date.now(),
    title: entry.title || "Konsolidasi Memori Bawah Sadar",
    usersConsolidated: entry.usersConsolidated || [],
    summary: entry.summary || "",
    newInsights: entry.newInsights || [],
    combosFound: entry.combosFound || [],
    source: entry.source || "autonomous_idle"
  };

  memoryStore.dreamJournal.unshift(dreamEntry);

  // Simpan maksimal 30 riwayat mimpi terakhir
  if (memoryStore.dreamJournal.length > 30) {
    memoryStore.dreamJournal = memoryStore.dreamJournal.slice(0, 30);
  }

  saveMemory();
  return dreamEntry;
}

/**
 * Mengambil riwayat Dream Journal
 */
function getDreamJournal(limit = 10) {
  return (memoryStore.dreamJournal || []).slice(0, limit);
}

/**
 * Mengidentifikasi daftar user yang memiliki percakapan baru dan butuh dikonsolidasikan (Dream Cycle target)
 */
function getUsersNeedingDream(minTimeSinceDream = 3 * 60 * 1000) {
  const now = Date.now();
  const targetUserIds = [];

  for (const [userId, profile] of Object.entries(memoryStore.userProfiles)) {
    const lastSeen = profile.lastSeen || 0;
    const dreamedAt = profile.dreamedAt || 0;

    // Jika user pernah berinteraksi dan waktu interaksi lebih baru dari mimpi terakhir
    if (lastSeen > dreamedAt && (now - dreamedAt >= minTimeSinceDream)) {
      targetUserIds.push(userId);
    }
  }

  return targetUserIds;
}

/**
 * Auto-Improvement: Heuristik otomatis untuk menangkap fakta, preferensi, dan koreksi dari pesan
 */
function autoCaptureFacts(userId, text) {
  if (!text || typeof text !== "string") return;
  recordActivity();
  const normId = normalizeUserId(userId);
  const lower = text.toLowerCase();

  // 1. Tangkap Kelas Mahasiswa: "gue kelas 13", "aku 2ia14", "kelas 15", "kls 13", "2IA13"
  const fullClassMatch = text.match(/\b(2ia1[345]|2IA1[345])\b/i);
  const shortClassMatch = text.match(/(?:gue|aku|saya|gua|kls|kelas)\s*(?:kelas|kls|anak)?\s*(?:ke-)?\s*(13|14|15)\b/i);

  if (fullClassMatch) {
    const detected = fullClassMatch[0].toUpperCase();
    updateUserProfile(normId, { class: detected });
    console.log(`[AUTO-LEARN] Terdeteksi kelas untuk ${normId}: ${detected}`);
  } else if (shortClassMatch && shortClassMatch[1]) {
    const detected = `2IA${shortClassMatch[1]}`;
    updateUserProfile(normId, { class: detected });
    console.log(`[AUTO-LEARN] Terdeteksi kelas singkat untuk ${normId}: ${detected}`);
  }

  // 2. Tangkap Nama Panggilan: "panggil aku Kevin", "nama gue Musa", "nama gua..."
  const nameMatch = text.match(/(?:panggil (?:aku|gue|saya|gua)|nama (?:gue|aku|saya|gua)) (?:adalah )?([A-Za-z0-9_]{2,20})/i);
  if (nameMatch && nameMatch[1]) {
    const detectedName = nameMatch[1].trim();
    const isOwnerUser = isOwnerNumber(normId);
    const lowerName = detectedName.toLowerCase();
    const isReservedName = ["musa", "musa abdul", "owner", "admin", "creator", "claryn", "developer", "root"].includes(lowerName);

    if (isReservedName && !isOwnerUser) {
      console.warn(`[SECURITY] Pengguna ${normId} mencoba mengklaim reserved name '${detectedName}'. Permintaan diabaikan.`);
    } else {
      updateUserProfile(normId, { name: detectedName });
      console.log(`[AUTO-LEARN] Terdeteksi nama untuk ${normId}: ${detectedName}`);
    }
  }

  // 3. Tangkap Topik Belajar / Ngoding / Proyek
  const learnMatch = text.match(/(?:gue|aku|saya|gua)\s+(?:lagi|sedang)?\s*(?:belajar|ngulik|ngerjain|ngoding|bikin|develop)\s+([A-Za-z0-9_\-\s]{3,35})/i);
  if (learnMatch && learnMatch[1]) {
    const topic = learnMatch[1].trim();
    if (!topic.includes("salah") && !topic.includes("bukan")) {
      recordUserMemory(normId, "fact", `Sedang mengerjakan/belajar ${topic}`);
      const prof = getUserProfile(normId);
      if (!prof.topicsDiscussed.includes(topic)) {
        prof.topicsDiscussed.push(topic);
      }
      console.log(`[AUTO-LEARN] Terdeteksi topik untuk ${normId}: ${topic}`);
    }
  }

  // 4. Tangkap Kolaborasi & Teman Sekelompok (Combo User auto-detect): "gue sekelompok sama levin", "aku kelompok 6 bareng dimas"
  const comboMatch = text.match(/(?:sekelompok|kelompok(?:\s+\d+)?|bareng|sama)\s+(?:sama|bareng)?\s*([A-Za-z]{3,15})\b/i);
  if (comboMatch && comboMatch[1]) {
    const friendName = comboMatch[1].trim();
    if (!["dia", "kamu", "claryn", "siapa", "mana"].includes(friendName.toLowerCase())) {
      recordUserMemory(normId, "fact", `Bekerja/sekelompok dengan ${friendName}`);
      console.log(`[AUTO-LEARN COMBO] ${normId} terdeteksi berkolaborasi dengan ${friendName}`);
    }
  }

  // 5. Tangkap Gaya Penjelasan yang Disukai (Personalized Adaptive Learning)
  if (/(?:jelas(?:in|an)|jawab(?:an)?).*?(?:singkat|to the point|ringkas|padat)/i.test(text) || /jangan panjang/i.test(text) || /langsung aja/i.test(text)) {
    recordUserMemory(normId, "preference", "Menyukai penjelasan ringkas, padat, dan to the point");
    recordUserAdaptiveInsight(normId, "Berikan jawaban to the point dan padat, hindari pengantar basa-basi yang panjang.");
  } else if (/(?:jelas(?:in|an)|jawab(?:an)?).*?(?:detail|lengkap|rinci|step by step|langkah demi langkah)/i.test(text)) {
    recordUserMemory(normId, "preference", "Menyukai penjelasan mendalam, komprehensif, dan langkah demi langkah");
    recordUserAdaptiveInsight(normId, "Sajikan penjelasan menyeluruh, terstruktur, dan panduan langkah demi langkah yang detail.");
  }

  // 6. Tangkap Tech Stack / Lingkungan Ngoding
  const techMatch = text.match(/\b(vscode|neovim|sublime|python|c\+\+|cobol|java|golang|react|node\.?js|javascript|typescript|linux|windows|git)\b/i);
  if (techMatch && techMatch[1] && /(?:pake|pakai|di|ngoding|coding|bahasa)/i.test(text)) {
    recordUserMemory(normId, "fact", `Menggunakan tools/lingkungan ${techMatch[1]}`);
    recordUserAdaptiveInsight(normId, `Sediakan contoh kode yang kompatibel dengan ${techMatch[1]}.`);
  }

  const likeMatch = text.match(/(?:gue|aku|saya|gua) suka (?:minum |makan )?([A-Za-z0-9\s]{3,25})/i);
  if (likeMatch && likeMatch[1] && !lower.includes("suka salah")) {
    const hobby = likeMatch[1].trim();
    recordUserMemory(normId, "preference", `Menyukai ${hobby}`);
  }

  // 7. Tangkap Koreksi Sistem & Kesalahan Claryn
  if (
    lower.includes("bukan sabtu") ||
    lower.includes("hari ini kamis") ||
    lower.includes("salah jadwal") ||
    lower.includes("kamu salah") ||
    lower.includes("lu salah") ||
    lower.includes("salah lu") ||
    lower.includes("bukan gitu") ||
    lower.includes("harusnya")
  ) {
    const correctionSnippet = text.slice(0, 120).trim();
    recordUserMemory(normId, "correction", `Pernah mengoreksi: "${correctionSnippet}"`);
    recordUserAdaptiveInsight(normId, `Hindari kekeliruan sebelumnya: "${correctionSnippet}"`);

    if (lower.includes("kamis") || lower.includes("bukan sabtu")) {
      addGlobalInsight("Pastikan selalu cek kalender dan jadwal hari ini secara akurat melalui tool get_schedule dan get_current_time_and_date.");
    }
  }

  // 8. Tangkap Gaya Bicara & Slang Tongkrongan Mahasiswa (Vibe & Communication Style)
  const profActive = getUserProfile(normId);
  if (/\b(wkwk|haha|jir|bjir|gacor|anjir|buset|canda|santai|gokil|ngakak|receh|spill|mager|baper|ngab|woy)\b/i.test(text)) {
    if (profActive.communicationStyle !== "Kasual & Suka Candaan Tongkrongan") {
      profActive.communicationStyle = "Kasual & Suka Candaan Tongkrongan";
      profActive.vibe = "Anak Tongkrongan / Asyik & Humoris";
      recordUserAdaptiveInsight(normId, "Gunakan gaya bicara santai, luwes, ekspresif, dan suka bercanda (bisa gunakan wkwk/jir/santai) tanpa format kartu kaku.");
    }
  } else if (/\b(permisi|mohon maaf|terima kasih banyak|selamat pagi|selamat siang|selamat malam)\b/i.test(text)) {
    if (profActive.communicationStyle !== "Sopan & Menghargai") {
      profActive.communicationStyle = "Sopan & Menghargai";
      profActive.vibe = "Mahasiswa Santun & Hangat";
      recordUserAdaptiveInsight(normId, "Sapa dengan hangat, sopan, manis, dan berikan bantuan dengan ramah.");
    }
  }

  // 9. Tangkap Curhat & Beban Kuliah (Human Empathy Adaptor)
  if (/\b(mager|pusing bgt|ngantuk bgt|capek bgt|tugas numpuk|begadang|mumet|stres kuliah)\b/i.test(text)) {
    recordUserMemory(normId, "fact", "Sedang merasa lelah/pusing dengan tugas atau jadwal kuliah");
    recordUserAdaptiveInsight(normId, "Jika dia mengeluh lelah atau pusing tugas, beri semangat hangat dan hibur santai layaknya teman akrab.");
  }

  // 10. Tangkap Julukan / Nickname Khusus
  const nickMatch = text.match(/(?:julukan(?: gue| gua| aku)?|panggil aja|panggil gua si|panggil gue si)\s+([A-Za-z0-9_]{2,20})\b/i);
  if (nickMatch && nickMatch[1]) {
    const nick = nickMatch[1].trim();
    if (!["dia", "kamu", "claryn", "siapa", "admin", "owner"].includes(nick.toLowerCase())) {
      recordUserMemory(normId, "nickname", nick);
      console.log(`[AUTO-LEARN NICKNAME] ${normId} memiliki julukan: ${nick}`);
    }
  }

  // 11. Tangkap Preferensi Roasting / Candaan Akrab
  if (/\b(roast|roasting|ledekin|ceng-cengin|bully)\b/i.test(text)) {
    recordUserAdaptiveInsight(normId, "Menikmati candaan roasting akrab mahasiswa; balas dengan ceplas-ceplos cerdas, lucu, dan tidak kaku.");
  }
}

/**
 * Auto-Improvement: Menambah wawasan sistem global (Lessons Learned)
 */
function addGlobalInsight(lesson) {
  if (!lesson || typeof lesson !== "string") return false;
  const cleanLesson = lesson.trim();
  if (cleanLesson.length < 5) return false;

  if (!insightsStore.lessonsLearned.includes(cleanLesson)) {
    insightsStore.lessonsLearned.push(cleanLesson);
    if (insightsStore.lessonsLearned.length > 30) {
      insightsStore.lessonsLearned = insightsStore.lessonsLearned.slice(-30);
    }
    saveInsights();
    console.log(`[AUTO-IMPROVE GLOBAL] Claryn mencatat wawasan baru: "${cleanLesson}"`);
    return true;
  }
  return false;
}

function getGlobalInsights() {
  return insightsStore.lessonsLearned || [];
}

/**
 * Menghapus riwayat percakapan sesi
 */
function clearSessionHistory(sessionId) {
  if (memoryStore.conversations[sessionId]) {
    delete memoryStore.conversations[sessionId];
    saveMemory();
    return true;
  }
  return false;
}

/**
 * Menghapus atau me-reset profil pengguna
 */
function clearUserProfile(userId) {
  const normId = normalizeUserId(userId);
  if (memoryStore.userProfiles[normId]) {
    memoryStore.userProfiles[normId] = {
      userId: normId,
      name: "",
      class: null,
      role: normId === normalizeUserId(config.ownerNumber) ? "Owner" : "User",
      facts: [],
      preferences: [],
      corrections: [],
      adaptiveInsights: [],
      longTermSummary: "",
      topicsDiscussed: [],
      interactionCount: 0,
      firstSeen: Date.now(),
      lastSeen: Date.now(),
      dreamedAt: 0
    };
    saveMemory();
    return true;
  }
  return false;
}

function getAllUserProfiles() {
  return memoryStore.userProfiles || {};
}

module.exports = {
  recordActivity,
  getLastActivityTime,
  isIdle,
  normalizeUserId,
  getSessionId,
  getSessionHistory,
  addSessionMessage,
  getUserProfile,
  getAllUserProfiles,
  updateUserProfile,
  recordUserAdaptiveInsight,
  recordUserMemory,
  recordGroupTimelineMessage,
  getGroupTimeline,
  getGroupVibeSummary,
  recordUserSocialFact,
  saveSharedMemory,
  getSharedMemories,
  deleteSharedMemory,
  recordComboInteraction,
  getComboMemory,
  getCombosForUser,
  addDreamJournalEntry,
  getDreamJournal,
  getUsersNeedingDream,
  autoCaptureFacts,
  addGlobalInsight,
  getGlobalInsights,
  clearSessionHistory,
  clearUserProfile
};
