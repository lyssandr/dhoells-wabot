const fs = require("fs");
const path = require("path");
const config = require("../../config");
const { getWIBTime } = require("../utils/timeHelper");
const { getScheduleAnalysisForDay } = require("../utils/scheduleHelper");
const { getTargetNotif, getAllActiveTargets, isGlobalEnabled } = require("../database/notifManager");
const jadwalData = require("../database/jadwalData.json");

// Cache untuk melacak notifikasi yang sudah terkirim hari ini agar tidak dobel
const sentHistory = new Set();
let lastCleanDate = "";

function cleanOldHistory(currentDateStr) {
  if (lastCleanDate !== currentDateStr) {
    sentHistory.clear();
    lastCleanDate = currentDateStr;
  }
}

// In-Memory Cache untuk daftar grup agar TIDAK dihantam 'rate-overlimit' dari WhatsApp server
let cachedGroupTargets = null;
let lastGroupFetchTime = 0;
const GROUP_CACHE_TTL = 15 * 60 * 1000; // Cache 15 menit
let lastRateLimitLogged = 0;

function invalidateGroupCache() {
  cachedGroupTargets = null;
  lastGroupFetchTime = 0;
}

// Ambil seluruh grup WhatsApp tempat bot bergabung secara otomatis (AUTO ON)
async function getActiveGroupTargets(sock) {
  const now = Date.now();
  // Gunakan cache jika masih dalam kurun waktu TTL (15 menit)
  if (cachedGroupTargets && (now - lastGroupFetchTime < GROUP_CACHE_TTL)) {
    return cachedGroupTargets;
  }

  const targets = [];
  try {
    const participating = await sock.groupFetchAllParticipating();
    const groupJids = Object.keys(participating || {});

    for (const jid of groupJids) {
      if (!jid.endsWith("@g.us")) continue; // Hanya khusus grup WhatsApp!

      const groupData = participating[jid] || {};
      const subject = groupData.subject || "Grup WhatsApp";
      const customSetting = getTargetNotif(jid);

      // Jika ada grup yang dinonaktifkan secara eksplisit, lewati
      if (customSetting && customSetting.enabled === false) {
        continue;
      }

      // Deteksi otomatis kelas dari nama grup jika belum disetel manual
      let className = "ALL";
      if (customSetting && customSetting.className) {
        className = customSetting.className;
      } else {
        const upperSubj = subject.toUpperCase();
        if (upperSubj.includes("2IA13")) {
          className = "2IA13";
        } else if (upperSubj.includes("2IA14")) {
          className = "2IA14";
        } else if (upperSubj.includes("2IA15")) {
          className = "2IA15";
        }
      }

      targets.push({
        jid,
        name: subject,
        className
      });
    }

    cachedGroupTargets = targets;
    lastGroupFetchTime = now;
    return targets;
  } catch (err) {
    const isRateLimit = String(err.message || "").toLowerCase().includes("rate-overlimit");
    if (isRateLimit) {
      // Tunda percobaan fetch baru selama 5 menit agar WhatsApp server tidak kebanjiran request berulang
      lastGroupFetchTime = now - (GROUP_CACHE_TTL - 5 * 60 * 1000);
      if (now - lastRateLimitLogged > 5 * 60 * 1000) {
        console.warn(`[NOTIF CACHE] WhatsApp server rate-limit (rate-overlimit). Menggunakan cache grup cadangan (${cachedGroupTargets ? cachedGroupTargets.length : 0} grup terdaftar).`);
        lastRateLimitLogged = now;
      }
    } else {
      console.error("Gagal mengambil daftar grup untuk notifikasi:", err.message);
    }

    if (cachedGroupTargets && cachedGroupTargets.length > 0) {
      return cachedGroupTargets;
    }

    // Fallback sekunder: ambil dari daftar target yang pernah tersimpan
    try {
      const savedTargets = getAllActiveTargets().filter(t => t.jid && t.jid.endsWith("@g.us"));
      if (savedTargets.length > 0) {
        return savedTargets;
      }
    } catch (_) {}

    return [];
  }
}

async function checkAndSendNotifications(sock) {
  if (!sock) return;

  // Saklar master auto-notif (2026-11-18, perintah owner): kalau dimatikan
  // owner, tidak ada grup yang dikirimi pengingat apa pun.
  if (!isGlobalEnabled()) return;

  const now = getWIBTime();
  const dateKey = now.format("YYYY-MM-DD");
  const todayName = now.locale("id").format("dddd");
  const currentMinutes = now.hours() * 60 + now.minutes();
  const currentTimeStr = now.format("HH:mm");

  cleanOldHistory(dateKey);

  const groupTargets = await getActiveGroupTargets(sock);
  if (groupTargets.length === 0) return;

  for (const group of groupTargets) {
    const classesToCheck =
      group.className === "ALL"
        ? Object.keys(jadwalData.classes)
        : [group.className];

    for (const className of classesToCheck) {
      const scheduleInfo = getScheduleAnalysisForDay(className, todayName, currentMinutes);
      if (!scheduleInfo.allToday || scheduleInfo.allToday.length === 0) continue;

      for (const item of scheduleInfo.allToday) {
        if (item.timing.isFlexible) continue;

        const startM = item.timing.startM;
        const reminder30M = startM - 30; // H-30 menit
        const reminder15M = startM - 15; // H-15 menit

        const courseKey = `${dateKey}_${group.jid}_${className}_${item.matkul.replace(/\s+/g, "")}`;

        const icon = item.tipe === "Praktikum Lab" ? "🔬" : (item.matkul.toLowerCase().includes("praktikum") ? "💻" : "📖");
        const roleLabel = item.tipe === "Praktikum Lab" ? "Pengajar/Asisten" : "Dosen";
        const catatanLine = item.catatan ? `│ ℹ️ *Catatan:* ${item.catatan}\n` : "";

        // =========================================================================
        // 1. CHECKPOINT H-30 MENIT (Pengingat 30 Menit Sebelum Kuliah Dimulai)
        // =========================================================================
        const h30Key = `${courseKey}_H30`;
        const isH30Time =
          currentMinutes >= reminder30M && currentMinutes < reminder30M + 2;

        if (isH30Time && !sentHistory.has(h30Key)) {
          sentHistory.add(h30Key);

          const h30Message = `
╔════════════════════════════════════╗
   ✧ ✦  Ｒ Ｅ Ｍ Ｉ Ｎ Ｄ Ｅ Ｒ  ✦ ✧
   « Pengingat Kuliah H-30 Menit »
╚════════════════════════════════════╝

╭─「 ⏰ ＩＮＦＯ  ＷＡＫＴＵ 」
│ 🏷️ *Grup:* ${group.name}
│ 📅 *Hari/Tgl:* ${todayName}, ${now.locale("id").format("DD MMMM YYYY")}
│ 🕒 *Waktu Notif:* ${currentTimeStr} WIB
╰───────────────────────────

Halo semuanya! Claryn mengingatkan **30 menit lagi** sesi akan dimulai:

╭─「 ${icon} *${item.matkul}* 」
│ 🏫 *Kelas:* ${className}
│ ⏰ *Waktu:* ${item.timing.timeStr} (Mulai ${item.timing.startStr} WIB)
│ 📍 *Ruangan:* ${item.ruang}
│ 👨‍🏫 *${roleLabel}:* ${item.dosen}
${catatanLine}╰───────────────────────────

💡 _Persiapkan materi dan perlengkapan perkuliahan kamu ya! Semangat belajarnya! ✨_

${config.footer}
`.trim();

          try {
            await sock.sendMessage(group.jid, { text: h30Message });
            console.log(`[NOTIF GRUP H-30] Terkirim ke: ${group.name} (${className} - ${item.matkul})`);
          } catch (err) {
            console.error(`Gagal mengirim notif H-30 ke ${group.name}:`, err.message);
          }
        }

        // =========================================================================
        // 2. CHECKPOINT H-15 MENIT (Pengingat 15 Menit Sebelum Kuliah Dimulai)
        // =========================================================================
        const h15Key = `${courseKey}_H15`;
        const isH15Time =
          currentMinutes >= reminder15M && currentMinutes < reminder15M + 2;

        if (isH15Time && !sentHistory.has(h15Key)) {
          sentHistory.add(h15Key);

          const h15Message = `
╔════════════════════════════════════╗
   ✧ ✦  Ｒ Ｅ Ｍ Ｉ Ｎ Ｄ Ｅ Ｒ  ✦ ✧
   « Pengingat Kuliah H-15 Menit »
╚════════════════════════════════════╝

╭─「 ⏳ ＩＮＦＯ  ＷＡＫＴＵ 」
│ 🏷️ *Grup:* ${group.name}
│ 📅 *Hari/Tgl:* ${todayName}, ${now.locale("id").format("DD MMMM YYYY")}
│ 🕒 *Waktu Notif:* ${currentTimeStr} WIB
╰───────────────────────────

Perhatian semuanya! Tinggal **15 menit lagi** sesi akan dimulai:

╭─「 ${icon} *${item.matkul}* 」
│ 🏫 *Kelas:* ${className}
│ ⏰ *Waktu:* ${item.timing.timeStr} (Pukul ${item.timing.startStr} WIB)
│ 📍 *Ruangan:* ${item.ruang}
│ 👨‍🏫 *${roleLabel}:* ${item.dosen}
${catatanLine}╰───────────────────────────

💡 _Pastikan teman-teman sudah siap di ruangan atau device masing-masing ya! ✨_

${config.footer}
`.trim();

          try {
            await sock.sendMessage(group.jid, { text: h15Message });
            console.log(`[NOTIF GRUP H-15] Terkirim ke: ${group.name} (${className} - ${item.matkul})`);
          } catch (err) {
            console.error(`Gagal mengirim notif H-15 ke ${group.name}:`, err.message);
          }
        }

        // =========================================================================
        // 3. CHECKPOINT SAAT MASUK JADWAL (Tepat Saat Jam Kuliah Dimulai)
        // =========================================================================
        const exactKey = `${courseKey}_EXACT`;
        const isExactTime =
          currentMinutes >= startM && currentMinutes < startM + 2;

        if (isExactTime && !sentHistory.has(exactKey)) {
          sentHistory.add(exactKey);

          const exactMessage = `
╔════════════════════════════════════╗
   ✧ ✦  Ｋ Ｕ Ｌ Ｉ Ａ Ｈ  Ｍ Ｕ Ｌ Ａ Ｉ  ✦ ✧
   « Sesi Sedang Berlangsung »
╚════════════════════════════════════╝

╭─「 🔔 ＩＮＦＯ  ＷＡＫＴＵ 」
│ 🏷️ *Grup:* ${group.name}
│ 📅 *Hari/Tgl:* ${todayName}, ${now.locale("id").format("DD MMMM YYYY")}
│ 🕒 *Waktu Mulai:* ${item.timing.startStr} WIB
╰───────────────────────────

Perkuliahan/Praktikum sekarang telah resmi dimulai!

╭─「 ${icon} *${item.matkul}* 」
│ 🏫 *Kelas:* ${className}
│ ⏰ *Waktu:* ${item.timing.timeStr}
│ 📍 *Ruangan:* ${item.ruang}
│ 👨‍🏫 *${roleLabel}:* ${item.dosen}
${catatanLine}╰───────────────────────────

💡 _Jangan lupa untuk presensi/absen dan mengikuti perkuliahan dengan tertib ya! Selamat belajar! ✨_

${config.footer}
`.trim();

          try {
            await sock.sendMessage(group.jid, { text: exactMessage });
            console.log(`[NOTIF GRUP EXACT] Terkirim ke: ${group.name} (${className} - ${item.matkul})`);
          } catch (err) {
            console.error(`Gagal mengirim notif EXACT ke ${group.name}:`, err.message);
          }
        }
      }
    }
  }
}

let intervalTimer = null;

function startNotificationService(sock) {
  if (intervalTimer) clearInterval(intervalTimer);

  console.log("⏰ Layanan Auto Notification Claryn (AUTO ON Khusus Grup: H-30, H-15, & Saat Mulai) aktif.");

  // Jalankan interval pemeriksaan setiap 30 detik
  intervalTimer = setInterval(() => {
    checkAndSendNotifications(sock).catch(err => {
      console.error("Error dalam notification service:", err);
    });
  }, 30000);

  // Pemeriksaan saat awal bot hidup
  setTimeout(() => {
    checkAndSendNotifications(sock).catch(() => {});
  }, 3000);
}

module.exports = {
  startNotificationService,
  checkAndSendNotifications,
  getActiveGroupTargets,
  invalidateGroupCache
};
