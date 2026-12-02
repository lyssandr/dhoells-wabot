const config = require("../../config");
const { askClaryn } = require("../services/aiService");
const {
  clearSessionHistory,
  getSessionId,
  getUserProfile,
  clearUserProfile,
  getGlobalInsights,
  getCombosForUser,
  getDreamJournal
} = require("../database/memoryManager");
const { runDreamCycle } = require("../services/dreamService");
const {
  detectMediaFromMessage,
  downloadMediaBuffer,
  processMediaPayload
} = require("../utils/mediaHelper");
const { sendInteractiveButtons } = require("../utils/buttonHelper");
const { sendFormatted } = require("../utils/waFormat");

module.exports = {
  name: "claryn",
  aliases: ["ai", "ask", "tanya", "chat", "c", "bot"],
  description: "Asisten virtual pintar Claryn bertenaga Gemini 3.8 Flash Medium dengan per-user memory, auto-improvement, pembaca gambar multimodal, pembaca semua format file program, tools real-time cuaca, waktu, jadwal, dan akses proyek Owner",
  execute: async ({
    sock,
    from,
    m,
    args,
    text,
    isGroup,
    isOwner,
    senderNumber,
    senderName,
    groupName,
    quoted,
    mentions,
    groupMetadata
  }) => {
    const subCmd = (args[0] || "").toLowerCase();

    // 1. Reset Memori Sesi Percakapan (.claryn reset / .claryn clear)
    if (subCmd === "reset" || subCmd === "clear") {
      const sessionId = getSessionId(isGroup, from, senderNumber);
      clearSessionHistory(sessionId);

      const resetText = `
╔════════════════════════════════════╗
   ✧ ✦  Ｒ Ｅ Ｓ Ｅ Ｔ  Ｍ Ｅ Ｍ Ｏ Ｒ Ｉ  ✦ ✧
╚════════════════════════════════════╝

╭─「 🧹 ＳＴＡＴＵＳ 」
│ Memori percakapan kita pada sesi ini
│ telah berhasil dibersihkan!
╰───────────────────────────

Sekarang kita bisa mulai obrolan baru dari awal ya kak! Claryn siap mendengarkan. ✨
${config.footer}
`.trim();

      const resetButtons = [
        {
          name: "quick_reply",
          buttonParamsJson: {
            display_text: "🌸 Menu Utama",
            id: `${config.prefix}menu`
          }
        },
        {
          name: "quick_reply",
          buttonParamsJson: {
            display_text: "⏱️ Jadwal Kuliah",
            id: `${config.prefix}jadwal`
          }
        }
      ];

      try {
        return await sendInteractiveButtons(sock, from, {
          title: "🧹 RESET MEMORI SESI",
          text: resetText,
          buttons: resetButtons,
          quoted: m
        });
      } catch {
        return await sock.sendMessage(from, { text: resetText }, { quoted: m });
      }
    }

    // 2. Lihat Profil Memori Per-User (.claryn profil / .claryn memory / .claryn me)
    if (subCmd === "profil" || subCmd === "profile" || subCmd === "memory" || subCmd === "me") {
      const profile = getUserProfile(senderNumber);
      const factsText = profile.facts && profile.facts.length > 0
        ? profile.facts.map(f => `⭔ ${f}`).join("\n│ ")
        : "_Belum ada fakta personal yang tersimpan._";

      const prefText = profile.preferences && profile.preferences.length > 0
        ? profile.preferences.map(p => `⭔ ${p}`).join("\n│ ")
        : "_Belum ada preferensi khusus._";

      const corText = profile.corrections && profile.corrections.length > 0
        ? profile.corrections.map(c => `⭔ ${c}`).join("\n│ ")
        : "_Belum pernah ada koreksi._";

      const adaptiveText = profile.adaptiveInsights && profile.adaptiveInsights.length > 0
        ? profile.adaptiveInsights.map(a => `⭔ ${a}`).join("\n│ ")
        : "_Belum ada aturan khusus, Claryn menggunakan mode adaptif standar._";

      const longTermText = profile.longTermSummary
        ? profile.longTermSummary
        : "_Memori jangka panjang akan otomatis dirangkum saat Dream Memory berjalan._";

      const userCombos = getCombosForUser(senderNumber);
      const comboText = userCombos.length > 0
        ? userCombos.map(c => `⭔ *${c.peerName}* (${c.relationship || "Sirkel/Grup"})`).join("\n│ ")
        : "_Belum ada sinergi kombo yang tercatat dengan rekan lain._";

      const profileCard = `
╔════════════════════════════════════╗
   ✧ ✦  Ｐ Ｒ Ｏ Ｆ Ｉ Ｌ  Ｍ Ｅ Ｍ Ｏ Ｒ Ｉ  ✦ ✧
   « Long-Term & Adaptive User Core »
╚════════════════════════════════════╝

╭─「 👤 ＩＤＥＮＴＩＴＡＳ 」
│ ⭔ *Nama:* ${profile.name || senderName || "Pengguna Baru"}
│ ⭔ *Nomor:* ${profile.userId || senderNumber}
│ ⭔ *Kelas:* ${profile.class ? `*${profile.class}*` : "_Belum ditentukan_"}
│ ⭔ *Vibe Tongkrongan:* ${profile.vibe || "Mahasiswa Santai"}
│ ⭔ *Gaya Bicara:* ${profile.communicationStyle || "Kasual & Hangat"}
│ ⭔ *Peran:* ${isOwner ? "👑 Owner Resmi" : "🎓 Mahasiswa / Pengguna"}
│ ⭔ *Interaksi:* ${profile.interactionCount || 0} obrolan
╰───────────────────────────

╭─「 🧠 ＡＴＵＲＡＮ  ＡＤＡＰＴＩＦ  ＵＳＥＲ 」
│ ${adaptiveText}
╰───────────────────────────

╭─「 🌌 ＭＥＭＯＲＩ  ＪＡＮＧＫＡ  ＰＡＮＪＡＮＧ 」
│ ${longTermText}
╰───────────────────────────

╭─「 👥 ＳＩＮＥＲＧＩ  ＫＯＭＢＯ (ＰＥＥＲＳ) 」
│ ${comboText}
╰───────────────────────────

╭─「 📌 ＦＡＫＴＡ  ＴＥＲＳＩＭＰＡＮ 」
│ ${factsText}
╰───────────────────────────

╭─「 💖 ＰＲＥＦＥＲＥＮＳＩ 」
│ ${prefText}
╰───────────────────────────

╭─「 ⚠️ ＣＡＴＡＴＡＮ  ＫＯＲＥＫＳＩ 」
│ ${corText}
╰───────────────────────────

💡 *Ketik .claryn dream* untuk memicu konsolidasi bawah sadar Dream Memory sekarang! ✨
${config.footer}
`.trim();

      const profileButtons = [
        {
          name: "quick_reply",
          buttonParamsJson: {
            display_text: "🌙 Dream Memory",
            id: `${config.prefix}claryn dream`
          }
        },
        {
          name: "quick_reply",
          buttonParamsJson: {
            display_text: "👥 Sinergi Combo",
            id: `${config.prefix}claryn combo`
          }
        },
        {
          name: "quick_reply",
          buttonParamsJson: {
            display_text: "🧠 Auto-Improve Log",
            id: `${config.prefix}claryn improve`
          }
        }
      ];

      try {
        return await sendInteractiveButtons(sock, from, {
          title: "👤 PROFIL MEMORI PERSONAL",
          text: profileCard,
          buttons: profileButtons,
          quoted: m
        });
      } catch {
        return await sock.sendMessage(from, { text: profileCard }, { quoted: m });
      }
    }

    // 3. Lihat Log Auto-Improvement (.claryn improve / .claryn lessons / .claryn wawasan)
    if (subCmd === "improve" || subCmd === "lessons" || subCmd === "wawasan" || subCmd === "belajar") {
      const profile = getUserProfile(senderNumber);
      const userAdaptive = profile.adaptiveInsights || [];
      const userList = userAdaptive.length > 0
        ? userAdaptive.map((ins, i) => `⭔ ${ins}`).join("\n│ ")
        : "_Belum ada aturan khusus, Claryn masih mempelajari preferensi kamu._";

      const insights = getGlobalInsights();
      const insightsList = insights.length > 0
        ? insights.map((ins, i) => `${i + 1}. ${ins}`).join("\n│ ")
        : "_Belum ada wawasan global yang dicatat._";

      const improveCard = `
╔════════════════════════════════════╗
   ✧ ✦  Ａ Ｕ Ｔ Ｏ - Ｉ Ｍ Ｐ Ｒ Ｏ Ｖ Ｅ  ✦ ✧
   « Claryn Continuous Learning »
╚════════════════════════════════════╝

Claryn secara mandiri belajar dari kesalahan, koreksi, dan interaksi agar respon semakin presisi dan tidak mengulang kesalahan masa lalu.

╭─「 🎯 ＡＴＵＲＡＮ  ＫＨＵＳＵＳ  ＵＳＥＲ  ＩＮＩ 」
│ ${userList}
╰───────────────────────────

╭─「 🧠 ＷＡＷＡＳＡＮ  ＧＬＯＢＡＬ  ＳＩＳＴＥＭ 」
│ ${insightsList}
╰───────────────────────────

✨ Seluruh wawasan di atas otomatis aktif pada setiap sesi obrolan Claryn!
${config.footer}
`.trim();

      const improveButtons = [
        {
          name: "quick_reply",
          buttonParamsJson: {
            display_text: "🌙 Dream Memory",
            id: `${config.prefix}claryn dream`
          }
        },
        {
          name: "quick_reply",
          buttonParamsJson: {
            display_text: "👤 Profil Memori",
            id: `${config.prefix}claryn profil`
          }
        },
        {
          name: "quick_reply",
          buttonParamsJson: {
            display_text: "🌸 Menu Utama",
            id: `${config.prefix}menu`
          }
        }
      ];

      try {
        return await sendInteractiveButtons(sock, from, {
          title: "🧠 CLARYN AUTO-IMPROVE",
          text: improveCard,
          buttons: improveButtons,
          quoted: m
        });
      } catch {
        return await sock.sendMessage(from, { text: improveCard }, { quoted: m });
      }
    }

    // 4. Memicu Dream Memory Secara Manual (.claryn dream / .claryn mimpi)
    if (subCmd === "dream" || subCmd === "mimpi") {
      try {
        await sock.sendMessage(from, {
          text: "🌙 *Claryn sedang memasuki alam mimpi...*\n_Mengkonsolidasikan memori obrolan, sinergi combo user, dan merumuskan aturan auto-improve baru..._ ✨"
        }, { quoted: m });

        const result = await runDreamCycle({ manual: true, senderNumber });

        const newInsightsList = result.newInsights && result.newInsights.length > 0
          ? result.newInsights.map(ins => `⭔ ${ins}`).join("\n│ ")
          : "_Memori sudah optimal, tidak ada anomali baru._";

        const combosList = result.combosDiscovered && result.combosDiscovered.length > 0
          ? result.combosDiscovered.map(c => `⭔ ${c}`).join("\n│ ")
          : "_Sinergi kelompok sudah terpetakan._";

        const dreamCard = `
╔════════════════════════════════════╗
   ✧ ✦  Ｄ Ｒ Ｅ Ａ Ｍ  Ｍ Ｅ Ｍ Ｏ Ｒ Ｉ  ✦ ✧
   « Subconscious Consolidation Result »
╚════════════════════════════════════╝

╭─「 🌙 ＳＴＡＴＵＳ  ＭＩＭＰＩ 」
│ ⭔ *Judul:* ${result.title}
│ ⭔ *Waktu Proses:* ${result.timeTakenMs || 0} ms
│ ⭔ *User Direfleksikan:* ${result.usersConsolidated?.join(", ") || "User Aktif"}
╰───────────────────────────

╭─「 📝 ＲＩＮＧＫＡＳＡＮ  ＫＯＮＳＯＬＩＤＡＳＩ 」
│ ${result.summary}
╰───────────────────────────

╭─「 💡 ＡＴＵＲＡＮ  ＡＤＡＰＴＩＦ  ＢＡＲＵ 」
│ ${newInsightsList}
╰───────────────────────────

╭─「 👥 ＫＯＭＢＯ  ＵＳＥＲ  ＴＥＲＰＥＴＡＫＡＮ 」
│ ${combosList}
╰───────────────────────────

✨ Memori bawah sadar Claryn kini semakin kokoh dan siap memberikan pelayanan terbaik!
${config.footer}
`.trim();

        const dreamButtons = [
          {
            name: "quick_reply",
            buttonParamsJson: {
              display_text: "👤 Cek Profil",
              id: `${config.prefix}claryn profil`
            }
          },
          {
            name: "quick_reply",
            buttonParamsJson: {
              display_text: "📖 Riwayat Mimpi",
              id: `${config.prefix}claryn dreamlog`
            }
          },
          {
            name: "quick_reply",
            buttonParamsJson: {
              display_text: "🌸 Menu Utama",
              id: `${config.prefix}menu`
            }
          }
        ];

        try {
          return await sendInteractiveButtons(sock, from, {
            title: "🌙 HASIL KONSOLIDASI DREAM MEMORY",
            text: dreamCard,
            buttons: dreamButtons,
            quoted: m
          });
        } catch {
          return await sock.sendMessage(from, { text: dreamCard }, { quoted: m });
        }
      } catch (eDream) {
        return await sock.sendMessage(from, {
          text: `⚠️ Kendala saat konsolidasi Dream Memory: ${eDream.message}`
        }, { quoted: m });
      }
    }

    // 5. Lihat Riwayat Dream Journal (.claryn dreamlog / .claryn logmimpi)
    if (subCmd === "dreamlog" || subCmd === "logmimpi" || subCmd === "jurnaldream") {
      const logs = getDreamJournal(5);
      if (logs.length === 0) {
        return await sock.sendMessage(from, {
          text: "🌙 _Belum ada catatan di Dream Journal. Ketik *.claryn dream* untuk memicu mimpi pertama Claryn!_ ✨"
        }, { quoted: m });
      }

      let logText = `
╔════════════════════════════════════╗
   ✧ ✦  Ｄ Ｒ Ｅ Ａ Ｍ  Ｊ Ｏ Ｕ Ｒ Ｎ Ａ Ｌ  ✦ ✧
   « Catatan Konsolidasi Bawah Sadar »
╚════════════════════════════════════╝\n\n`;

      logs.forEach((log, idx) => {
        const timeStr = new Date(log.timestamp).toLocaleString("id-ID", { timeZone: config.timezone || "Asia/Jakarta" });
        logText += `╭─「 🌙 Mimpi #${idx + 1}: ${log.title} 」\n`;
        logText += `│ ⏰ *Waktu:* ${timeStr}\n`;
        logText += `│ 👥 *User:* ${log.usersConsolidated?.join(", ") || "-"}\n`;
        logText += `│ 📝 *Intisari:* ${log.summary}\n`;
        logText += `╰───────────────────────────\n\n`;
      });

      logText += `${config.footer}`;

      return await sock.sendMessage(from, { text: logText.trim() }, { quoted: m });
    }

    // 6. Lihat Sinergi Kombo Pengguna (.claryn combo / .claryn hubungan / .claryn sinergi)
    if (subCmd === "combo" || subCmd === "hubungan" || subCmd === "sinergi" || subCmd === "peers") {
      const combos = getCombosForUser(senderNumber);
      if (combos.length === 0) {
        return await sock.sendMessage(from, {
          text: `👥 _Belum ada sinergi kombo yang terdeteksi untuk Anda. Sering-sering ngobrol bareng teman di grup dengan Claryn ya!_ ✨`
        }, { quoted: m });
      }

      let comboCard = `
╔════════════════════════════════════╗
   ✧ ✦  Ｃ Ｏ Ｍ Ｂ Ｏ  Ｕ Ｓ Ｅ Ｒ  ✦ ✧
   « Sinergi & Relasi Antar-Pengguna »
╚════════════════════════════════════╝\n\n`;

      combos.forEach((c, idx) => {
        comboCard += `╭─「 🤝 Kombo #${idx + 1}: ${c.peerName} 」\n`;
        comboCard += `│ 📱 *ID/No:* +${c.peerId}\n`;
        if (c.peerClass) comboCard += `│ 🎓 *Kelas:* ${c.peerClass}\n`;
        comboCard += `│ 🔗 *Relasi:* ${c.relationship || "Sirkel diskusi"}\n`;
        comboCard += `│ 💬 *Total Interaksi Bersama:* ${c.interactionCount} kali\n`;
        if (c.notes) comboCard += `│ 📝 *Catatan:* ${c.notes}\n`;
        if (c.sharedTopics && c.sharedTopics.length > 0) {
          comboCard += `│ 💡 *Topik Bersama:* ${c.sharedTopics.slice(0, 3).join(", ")}\n`;
        }
        comboCard += `╰───────────────────────────\n\n`;
      });

      comboCard += `💡 _Claryn memahami kerja sama dan dinamika antar-anggota secara otomatis!_\n`;
      comboCard += `${config.footer}`;

      return await sock.sendMessage(from, { text: comboCard.trim() }, { quoted: m });
    }

    // 4. Hapus Profil Personal (.claryn forget / .claryn resetprofil)
    if (subCmd === "forget" || subCmd === "resetprofil" || subCmd === "hapusprofil") {
      clearUserProfile(senderNumber);

      const forgetText = `
╔════════════════════════════════════╗
   ✧ ✦  Ｈ Ａ Ｐ Ｕ Ｓ  Ｐ Ｒ Ｏ Ｆ Ｉ Ｌ  ✦ ✧
╚════════════════════════════════════╝

╭─「 🗑️ ＳＴＡＴＵＳ 」
│ Seluruh memori profil personal kamu
│ (nama, kelas, preferensi, fakta)
│ telah berhasil dihapus bersih!
╰───────────────────────────

Claryn sekarang menganggapmu sebagai teman baru lagi ya kak. ✨
${config.footer}
`.trim();

      const forgetButtons = [
        {
          name: "quick_reply",
          buttonParamsJson: {
            display_text: "🌸 Menu Utama",
            id: `${config.prefix}menu`
          }
        },
        {
          name: "quick_reply",
          buttonParamsJson: {
            display_text: "⏱️ Jadwal Kuliah",
            id: `${config.prefix}jadwal`
          }
        }
      ];

      try {
        return await sendInteractiveButtons(sock, from, {
          title: "🗑️ HAPUS PROFIL PERSONAL",
          text: forgetText,
          buttons: forgetButtons,
          quoted: m
        });
      } catch {
        return await sock.sendMessage(from, { text: forgetText }, { quoted: m });
      }
    }

    // 5. Deteksi media lampiran (Gambar / Dokumen / File Program)
    let mediaPayload = null;
    const mediaDetection = detectMediaFromMessage(m, quoted);
    if (mediaDetection.hasMedia) {
      try {
        console.log(`[CLARYN MEDIA] Mendeteksi media: ${mediaDetection.type} (${mediaDetection.fileName || "unknown"})`);
        const buffer = await downloadMediaBuffer(mediaDetection.mediaMessage, sock);
        if (buffer) {
          mediaPayload = await processMediaPayload(buffer, mediaDetection);
          console.log(`[CLARYN MEDIA] Berhasil diproses: ${mediaPayload ? mediaPayload.type : "null"} (${mediaPayload?.fileName || ""})`);
        }
      } catch (err) {
        console.warn("[CLARYN MEDIA] Kendala unduh media:", err.message);
      }
    }

    let prompt = text.trim();

    // Jika tidak ada teks caption tetapi melampirkan media gambar/file
    if (!prompt && mediaPayload) {
      if (mediaPayload.type === "image") {
        prompt = "Tolong lihat, analisis, dan jelaskan isi gambar/foto ini ya Claryn! ✨";
      } else if (mediaPayload.type === "file") {
        prompt = `Tolong baca, analisis, dan jelaskan isi file ${mediaPayload.fileName} ini ya Claryn! ✨`;
      }
    }

    if (!prompt) {
      const guideText = `
╔════════════════════════════════════╗
   ✧ ✦  Ｃ Ｌ Ａ Ｒ Ｙ Ｎ  ✦ ✧
   « Intelligent Virtual Assistant »
╚════════════════════════════════════╝

Halo ${senderName || "kak"}! Ada yang bisa Claryn bantu hari ini? 🌸

╭─「 💡 ＣＡＲＡ  ＭＥＭＡＮＧＧＩＬ 」
│ ⭔ *${config.prefix}claryn <pertanyaan>*
│ ⭔ *${config.prefix}claryn profil* › _Cek memori profil kamu_
│ ⭔ *${config.prefix}claryn improve* › _Cek pembelajaran auto-improve_
│ ⭔ *${config.prefix}claryn reset* › _Bersihkan konteks obrolan_
│ ⭔ *${config.prefix}claryn forget* › _Reset fakta profil kamu_
│ ⭔ Di Chat Pribadi: _Langsung ketik saja tanpa prefix!_
╰───────────────────────────

╭─「 📸 ＧＡＭＢＡＲ, ＤＯＫＵＭＥＮ & ＳＴＩＫＥＲ 」
│ ⭔ 🖼️ *Baca Gambar/Foto:* Kirim gambar/foto (soal ujian, diagram, screenshot error)
│ ⭔ 📄 *Dokumen PDF, Word & Excel:* Kirim modul PDF puluhan halaman, file Word .docx, atau Excel .xlsx
│ ⭔ 💻 *File Program & Kodingan:* Kirim file kodingan (.js, .py, .java, .cpp, .cob, .asm, dll)
│ ⭔ 🎨 *Stiker & Reaksi Emoticon:* Claryn bereaksi emotikon like-human & bisa kirim stiker!
│ ⭔ 🔄 *Reply/Quote:* Cukup balas gambar/dokumen apa pun dengan *${config.prefix}claryn <pertanyaan>*!
╰───────────────────────────

╭─「 🛠️ ＴＯＯＬＳ  ＲＥＡＬ-ＴＩＭＥ 」
│ ⭔ ⏰ *Waktu Real-time:* Jam, menit, detik (WIB, WITA, WIT)
│ ⭔ 📅 *Kalender:* Hari, tanggal, bulan, tahun akurat
│ ⭔ 🌤️ *Cuaca Terkini:* Suhu, kondisi cuaca di Tambun Selatan & Kalimalang, Bekasi.
│ ⭔ 📚 *Jadwal Kuliah:* 2IA13, 2IA14, 2IA15, lab J323
│ ⭔ 🧠 *Memori Per-User:* Mengingat kelas, nama & preferensi
│ ⭔ 🚀 *Auto-Improve:* Belajar dari setiap koreksi otomatis
╰───────────────────────────

📌 *Contoh Penggunaan:*
 ⭔ *${config.prefix}claryn jadwal gue hari ini?*
 ⭔ *${config.prefix}claryn bagaimana cuaca di Tambun Selatan sekarang?*
 ⭔ *${config.prefix}claryn [Kirim/Balas Foto] Tolong jelaskan diagram ini*
 ⭔ *${config.prefix}claryn [Kirim/Balas File .py] Tolong cari bug di kodingan ini*
 ⭔ *${config.prefix}claryn profil* › _Lihat data yang diingat Claryn_
${
  isOwner && !isGroup
    ? `\n👑 *Khusus Owner (Akses File Proyek, hanya di chat pribadi):*
 ⭔ *${config.prefix}claryn Tolong cek isi file config.js*
 ⭔ *${config.prefix}claryn Tolong buatkan file baru src/test.js*
 ⭔ *${config.prefix}claryn Edit file jadwalData.json tambahkan info*`
    : ""
}

${config.footer}
`.trim();

      const guideButtons = [
        {
          name: "quick_reply",
          buttonParamsJson: {
            display_text: "👤 Profil Memori",
            id: `${config.prefix}claryn profil`
          }
        },
        {
          name: "quick_reply",
          buttonParamsJson: {
            display_text: "🧠 Auto-Improve",
            id: `${config.prefix}claryn improve`
          }
        },
        {
          name: "quick_reply",
          buttonParamsJson: {
            display_text: "🧹 Reset Sesi Chat",
            id: `${config.prefix}claryn reset`
          }
        },
        {
          name: "quick_reply",
          buttonParamsJson: {
            display_text: "🌸 Menu Utama",
            id: `${config.prefix}menu`
          }
        }
      ];

      try {
        return await sendInteractiveButtons(sock, from, {
          title: "🌸 CLARYN VIRTUAL ASSISTANT",
          text: guideText,
          buttons: guideButtons,
          quoted: m
        });
      } catch {
        return await sock.sendMessage(from, { text: guideText }, { quoted: m });
      }
    }

    // Tampilkan efek reaksi instan & sedang mengetik (typing indicator like-human)
    try {
      await sock.sendPresenceUpdate("composing", from);
      if (m && m.key) {
        const lowerP = prompt.toLowerCase();
        let reactEmoji = "✨";
        if (isOwner) {
          reactEmoji = /\b(makasih|keren|mantap|love|sayang)\b/i.test(lowerP) ? "💖" : "🌸";
        } else if (/\b(wkwk|haha|ngakak|lucu|jir|bjir|canda)\b/i.test(lowerP)) {
          reactEmoji = "😂";
        } else if (/\b(roast|ledek|savage|gacor|api)\b/i.test(lowerP)) {
          reactEmoji = "🔥";
        } else if (/\b(error|bug|help|tolong|pusing|mumet|capek|mager)\b/i.test(lowerP)) {
          reactEmoji = "🥺";
        } else if (/\b(tugas|kuliah|jadwal|modul|pdf|cobol|assembler)\b/i.test(lowerP)) {
          reactEmoji = "📚";
        } else if (mediaPayload?.type === "image") {
          reactEmoji = "🧐";
        } else if (mediaPayload?.type === "file") {
          reactEmoji = "📄";
        }
        await sock.sendMessage(from, { react: { text: reactEmoji, key: m.key } });
      }
    } catch (e) {
      // Abaikan jika presence/reaksi awal gagal
    }

    try {
      const response = await askClaryn({
        prompt,
        senderNumber,
        senderName,
        isOwner,
        isGroup,
        groupName,
        from,
        mediaData: mediaPayload,
        mentions,
        quoted,
        groupMetadata,
        sock,
        m
      });

      let finalResponse = response;
      const mentionMentions = [];
      const mentionRegex = /@(\d{7,18})/g;
      // Normalisasi format lokal @08xx ke @628xx terlebih dahulu agar mention Baileys sinkron tanpa mutasi string di loop
      finalResponse = finalResponse.replace(/@(08\d{7,14})\b/g, (_, p1) => `@62${p1.slice(1)}`);

      const matches = finalResponse.matchAll(mentionRegex);
      for (const match of matches) {
        const num = match[1];
        let jid = "";

        // Cek LID: Jika lebih dari 13 digit dan BUKAN awalan 62 atau 08
        if (num.length > 13 && !num.startsWith("62") && !num.startsWith("08")) {
          jid = `${num}@lid`;
        } else {
          jid = `${num}@s.whatsapp.net`;
        }

        if (!mentionMentions.includes(jid)) {
          mentionMentions.push(jid);
        }
      }

      await sendFormatted(sock, from, finalResponse, {
        quoted: m,
        mentions: mentionMentions.length > 0 ? mentionMentions : undefined
      });
    } catch (err) {
      console.error("Error askClaryn:", err);
      const errorMsg = `
⚠️ *Aduh, maaf ya kak!*
Claryn sempat mengalami kendala saat memproses jawaban:
_${err.message || "Gagal menghubungi model Google Antigravity"}_

Pastikan akun Google Antigravity OAuth aktif ya! ✨
`.trim();
      await sendFormatted(sock, from, errorMsg, { quoted: m });
    }
  }
};
