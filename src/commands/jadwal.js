const jadwalData = require("../database/jadwalData.json");
const config = require("../../config");
const { getWIBTime, getFormattedTime, getHariIndoFromOffset } = require("../utils/timeHelper");
const { getScheduleAnalysisForDay } = require("../utils/scheduleHelper");
const { sendInteractiveButtons } = require("../utils/buttonHelper");
const { isGlobalEnabled } = require("../database/notifManager");

function formatCardJadwal(item, jamMap) {
  let jamStr = "";
  if (item.waktu && item.waktu !== "-") {
    const shifts = item.waktu.split("/").map(s => s.trim());
    const firstShift = shifts[0];
    const lastShift = shifts[shifts.length - 1];
    const startHour = jamMap[firstShift]?.split("-")[0]?.trim();
    const endHour = jamMap[lastShift]?.split("-")[1]?.trim();
    if (startHour && endHour) {
      jamStr = `Shift ${item.waktu} (${startHour} - ${endHour} WIB)`;
    } else {
      jamStr = `Shift ${item.waktu}`;
    }
  } else {
    jamStr = "Fleksibel (Virtual Class)";
  }

  const icon = item.tipe === "Praktikum Lab" ? "🔬" : (item.matkul.toLowerCase().includes("praktikum") ? "💻" : "📖");
  const roleLabel = item.tipe === "Praktikum Lab" ? "Dosen/Asisten" : "Dosen";

  let card = `╭─「 ${icon} *${item.matkul}* 」
│ ⏰ *Waktu:* ${jamStr}
│ 📍 *Ruangan:* ${item.ruang}
│ 👨‍🏫 *${roleLabel}:* ${item.dosen}`;

  if (item.catatan) {
    card += `\n│ ℹ️ *Catatan:* ${item.catatan}`;
  }

  card += `\n╰───────────────────────────`;

  return card;
}

function getCurrentModaStatus(currentDateStr) {
  const pData = jadwalData.praktikumBigData;
  if (!pData) return null;

  for (const m of pData.modas.handsOn.pertemuan) {
    if (currentDateStr >= m.startDate && currentDateStr <= m.endDate) {
      return {
        tipe: "HANDS-ON (DGX A-100)",
        pertemuan: m.pertemuan,
        rentang: m.rentang,
        deskripsi: pData.modas.handsOn.deskripsi,
        link: pData.modas.handsOn.link
      };
    }
  }

  for (const m of pData.modas.selfStudy.pertemuan) {
    if (currentDateStr >= m.startDate && currentDateStr <= m.endDate) {
      return {
        tipe: "SELF STUDY (V-CLASS)",
        pertemuan: m.pertemuan,
        rentang: m.rentang,
        deskripsi: pData.modas.selfStudy.deskripsi,
        link: null
      };
    }
  }

  return null;
}

// Helper untuk merender tabel ruangan Lab Praktikum (J322, J1, ONLINE)
function renderLabRoomSchedule(roomKey) {
  const labInfo = jadwalData.praktikumInformatika;
  const roomData = labInfo.ruangan[roomKey];
  if (!roomData) return null;

  const daysOrder = ["Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
  let text = `
╔════════════════════════════════════╗
   ✧ ✦  Ｊ Ａ Ｄ Ｗ Ａ Ｌ  Ｌ Ａ Ｂ  ✦ ✧
   « ${roomData.nama} »
╚════════════════════════════════════╝

╭─「 🏛️ ＩＮＦＯ  ＲＵＡＮＧＡＮ 」
│ 📍 *Ruangan:* ${roomData.nama}
│ 🏢 *Laboratorium:* ${labInfo.institusi}
│ ℹ️ ${roomData.catatan.split(" | ").join("\n│     ")}
╰───────────────────────────\n\n`;

  // Hari kosong dilewati biar pesan tidak penuh seksi kosong
  // (ruang ONLINE cuma punya jadwal 2 hari dari 6).
  let anyDay = false;
  daysOrder.forEach(hari => {
    const list = roomData.jadwal[hari] || [];
    if (list.length === 0) return;
    anyDay = true;
    const hariTampil = hari === "Jumat" ? "Jum'at" : hari;
    text += `📅 *HARI ${hariTampil.toUpperCase()}*\n`;
    text += `──────────────────────\n`;
    list.forEach(item => {
      text += `╭─「 Shift ${item.shift} (${item.jam} WIB) 」\n`;
      text += `│ 🏛️ *Kelas:* ${item.kelas}\n`;
      // "(I) IMK / (II) PW" disingkat jadi "IMK / PW" — penjelasan
      // periodenya sudah ada di baris bawahnya.
      const matkulTampil = (item.periode1 && item.periode2)
        ? item.matkul.replace(/\(II\)\s*/g, "").replace(/\(I\)\s*/g, "")
        : item.matkul;
      text += `│ 🔬 *Mata Praktikum:* ${matkulTampil}\n`;
      if (item.periode1 && item.periode2) {
        text += `│ 🗓️ *Periode I (12 Okt):* ${item.periode1} | *Periode II (16 Nov):* ${item.periode2}\n`;
      }
      text += `╰───────────────────────────\n`;
    });
    text += `\n`;
  });
  if (!anyDay) text += `_Tidak ada jadwal praktikum di ruangan ini._\n\n`;

  text += `💡 _Ketik *${config.prefix}jadwal lab* untuk kembali ke menu praktikum lab._\n`;
  text += `${config.footer}`;
  return text.trim();
}

// "Berlaku mulai 12 Oktober 2026 (PAP1, ...)" -> "Berlaku mulai 12 Okt 2026"
// (daftar mata kuliahnya sudah ada di menu lab, di sini cukup tanggalnya)
function shortPeriode(s) {
  return String(s || "").split(" (")[0].replace("Oktober", "Okt").replace("November", "Nov");
}

// Helper untuk merender jadwal lab per kelas
function renderLabClassSchedule(className) {
  const labInfo = jadwalData.praktikumInformatika;
  const classSchedule = labInfo.jadwalKelas[className];
  if (!classSchedule || classSchedule.length === 0) return null;

  let text = `
╔════════════════════════════════════╗
   ✧ ✦  Ｊ Ａ Ｄ Ｗ Ａ Ｌ  Ｌ Ａ Ｂ  ✦ ✧
   « Kelas ${className} • PTA 2026/2027 »
╚════════════════════════════════════╝

╭─「 🏛️ ＩＮＦＯ  ＰＲＡＫＴＩＫＵＭ 」
│ 🏫 *Kelas:* ${className}
│ 🏢 *Laboratorium:* ${labInfo.institusi}
│ 🗓️ *Periode I:* ${shortPeriode(labInfo.keteranganPeriode.periode1)}
│ 🗓️ *Periode II:* ${shortPeriode(labInfo.keteranganPeriode.periode2)}
╰───────────────────────────\n\n`;

  classSchedule.forEach(item => {
    text += `╭─「 🔬 *${item.matkul}* 」\n`;
    text += `│ 📅 *Hari:* ${item.hari}\n`;
    text += `│ ⏰ *Waktu:* Shift ${item.shift} (${item.jam})\n`;
    text += `│ 📍 *Ruangan:* ${item.ruang}\n`;
    text += `│ ℹ️ *Periode:* ${item.periode}\n`;
    text += `╰───────────────────────────\n\n`;
  });

  text += `💡 _Ketik *${config.prefix}jadwal ${className.toLowerCase()}* untuk jadwal kuliah lengkap._\n`;
  text += `${config.footer}`;
  return text.trim();
}

// Helper untuk merender jadwal kursus LEPKOM per kelas
function renderLepkomClassSchedule(className) {
  const lepkom = jadwalData.lepkom;
  if (!lepkom) return null;
  const classSchedule = lepkom.jadwalKelas[className];
  if (!classSchedule || classSchedule.length === 0) return null;

  let text = `
╔════════════════════════════════════╗
   ✧ ✦  Ｊ Ａ Ｄ Ｗ Ａ Ｌ  Ｌ Ｅ Ｐ Ｋ Ｏ Ｍ  ✦ ✧
   « Kelas ${className} • ${lepkom.semester} »
╚════════════════════════════════════╝

╭─「 🏛️ ＩＮＦＯ  ＫＵＲＳＵＳ 」
│ 🏫 *Kelas:* ${className}
│ 🏢 *Penyelenggara:* ${lepkom.institusi}
│ 🔄 *Data diperbarui:* ${lepkom.diperbarui}
╰───────────────────────────\n\n`;

  classSchedule.forEach(item => {
    text += `╭─「 💻 *${item.kursus}* 」\n`;
    text += `│ 📅 *Hari:* ${item.hari}\n`;
    text += `│ ⏰ *Waktu:* Sesi ${item.sesi} (${item.jam} WIB)\n`;
    text += `│ 📍 *Ruang:* ${item.ruang} • ${item.lokasi}\n`;
    text += `│ 🔖 *Kode:* ${item.kode} • ${item.kategori}\n`;
    text += `╰───────────────────────────\n\n`;
  });

  text += `💡 _Ketik *${config.prefix}jadwal lepkom* untuk menu kursus LEPKOM._\n`;
  text += `${config.footer}`;
  return text.trim();
}

module.exports = {
  name: "jadwal",
  aliases: ["kuliah", "schedule", "jk", "bigdata", "praktikum", "sekarang", "saatini", "lab", "ilab", "j322", "j1", "lepkom"],
  description: "Melihat jadwal perkuliahan, jadwal aktif real-time, praktikum Big Data DGX, jadwal praktikum Laboratorium Informatika Gunadarma (Lab J322, Lab J1, Lab Online), dan jadwal kursus LEPKOM",
  execute: async ({ sock, from, m, args }) => {
    const availableClasses = Object.keys(jadwalData.classes);
    let targetClass = args[0] ? args[0].toUpperCase() : null;
    let filterParam = args[1] ? args[1].toLowerCase() : null;

    // Jika alias perintah langsung seperti .lab, .praktikum, .j322, .j1, .sekarang
    if (m.commandUsed === "lab" || m.commandUsed === "ilab") {
      filterParam = targetClass ? targetClass.toLowerCase() : null;
      targetClass = "LAB";
    } else if (m.commandUsed === "j322") {
      targetClass = "LAB";
      filterParam = "j322";
    } else if (m.commandUsed === "j1") {
      targetClass = "LAB";
      filterParam = "j1";
    } else if (m.commandUsed === "lepkom") {
      filterParam = targetClass ? targetClass.toLowerCase() : null;
      targetClass = "LEPKOM";
    } else if (m.commandUsed === "bigdata") {
      targetClass = "BIGDATA";
    }

    // =========================================================================
    // 1. JADWAL SAAT INI (.jadwal sekarang / .jadwal saatini / .sekarang)
    // =========================================================================
    if (
      targetClass === "SEKARANG" ||
      targetClass === "SAATINI" ||
      targetClass === "NOW" ||
      m.commandUsed === "sekarang" ||
      m.commandUsed === "saatini"
    ) {
      const now = getWIBTime();
      const todayName = now.locale("id").format("dddd");
      const todayDateStr = now.locale("id").format("DD MMMM YYYY");
      const currentMinutes = now.hours() * 60 + now.minutes();
      const currentTimeStr = now.format("HH:mm:ss");

      // Cek apakah user menentukan kelas
      const requestedClass = filterParam
        ? filterParam.toUpperCase()
        : (args[1] && availableClasses.includes(args[1].toUpperCase())
            ? args[1].toUpperCase()
            : (targetClass && availableClasses.includes(targetClass) ? targetClass : null));

      const classesToShow = requestedClass && availableClasses.includes(requestedClass)
        ? [requestedClass]
        : availableClasses;

      let resultText = `
╔════════════════════════════════════╗
   ✧ ✦  Ｊ Ａ Ｄ Ｗ Ａ Ｌ  ✦ ✧
   « Kuliah Aktif Real-Time WIB »
╚════════════════════════════════════╝

╭─「 ⏱️ ＩＮＦＯ  ＷＡＫＴＵ 」
│ 📅 *Hari/Tgl:* ${todayName}, ${todayDateStr}
│ ⏰ *Waktu Saat Ini:* ${currentTimeStr} WIB
╰───────────────────────────\n\n`;

      classesToShow.forEach(className => {
        const analysis = getScheduleAnalysisForDay(className, todayName, currentMinutes);
        resultText += `╭─「 🏛️ ＫＥＬＡＳ  ${className} 」\n`;

        if (!analysis.allToday || analysis.allToday.length === 0) {
          resultText += `│ 💤 *Status:* Tidak ada jadwal kuliah atau praktikum hari ini. Waktu santai! 👍\n╰───────────────────────────\n\n`;
          return;
        }

        // Sedang Berlangsung Sekarang
        if (analysis.activeCourse) {
          const ac = analysis.activeCourse;
          const sisaMenit = ac.timing.endM - currentMinutes;
          const icon = ac.tipe === "Praktikum Lab" ? "🔬" : (ac.matkul.toLowerCase().includes("praktikum") ? "💻" : "📖");
          resultText += `│ 🟢 *SEDANG BERLANGSUNG SEKARANG:*
│ ├ ${icon} *Matkul:* ${ac.matkul}
│ ├ ⏰ *Waktu:* ${ac.timing.timeStr} (Sisa ~${sisaMenit} menit)
│ ├ 📍 *Ruangan:* ${ac.ruang}
│ └ 👨‍🏫 *Pengajar:* ${ac.dosen}\n│\n`;
        } else {
          resultText += `│ ⚪ *Sedang Berlangsung:* Tidak ada mata kuliah/praktikum aktif jam ini.\n│\n`;
        }

        // Matkul Berikutnya Hari Ini
        if (analysis.nextCourse) {
          const nc = analysis.nextCourse;
          const menitMenuju = nc.timing.startM - currentMinutes;
          const icon = nc.tipe === "Praktikum Lab" ? "🔬" : (nc.matkul.toLowerCase().includes("praktikum") ? "💻" : "📖");
          resultText += `│ ⏳ *MATKUL/LAB BERIKUTNYA HARI INI:*
│ ├ ${icon} *Matkul:* ${nc.matkul}
│ ├ ⏰ *Waktu:* ${nc.timing.timeStr} (~${menitMenuju} menit lagi)
│ ├ 📍 *Ruangan:* ${nc.ruang}
│ └ 👨‍🏫 *Pengajar:* ${nc.dosen}\n`;
        } else if (analysis.completedCourses.length === analysis.allToday.length) {
          resultText += `│ 🏁 *Status:* Seluruh mata kuliah & praktikum hari ini telah selesai! 🎉\n`;
        } else {
          resultText += `│ 🏁 *Status:* Tidak ada jadwal mata kuliah lagi hari ini.\n`;
        }

        resultText += `╰───────────────────────────\n\n`;
      });

      resultText += isGlobalEnabled()
        ? `💡 _Notifikasi otomatis grup aktif di H-30m, H-15m, dan saat sesi dimulai!_\n`
        : `💡 _Auto-notif grup saat ini MATI (hanya owner yang bisa mengaktifkannya: ${config.prefix}notif on)._\n`;
      resultText += `${config.footer}`;

      const sekarangButtons = [
        {
          name: "quick_reply",
          buttonParamsJson: {
            display_text: "🏫 Jadwal 2IA13",
            id: `${config.prefix}jadwal 2ia13`
          }
        },
        {
          name: "quick_reply",
          buttonParamsJson: {
            display_text: "🏫 Jadwal 2IA14",
            id: `${config.prefix}jadwal 2ia14`
          }
        },
        {
          name: "quick_reply",
          buttonParamsJson: {
            display_text: "🏫 Jadwal 2IA15",
            id: `${config.prefix}jadwal 2ia15`
          }
        },
        {
          name: "quick_reply",
          buttonParamsJson: {
            display_text: "🔬 Jadwal Lab",
            id: `${config.prefix}jadwal lab`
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
          title: "⏱️ JADWAL KULIAH SAAT INI",
          text: resultText.trim(),
          buttons: sekarangButtons,
          quoted: m
        });
      } catch {
        return await sock.sendMessage(from, { text: resultText.trim() }, { quoted: m });
      }
    }

    // =========================================================================
    // 2. JADWAL BIG DATA / DGX (.jadwal bigdata / .jadwal dgx)
    // =========================================================================
    if (
      targetClass === "BIGDATA" ||
      targetClass === "DGX" ||
      targetClass === "KOMPUTASI" ||
      (targetClass === "PRAKTIKUM" && (filterParam === "bigdata" || filterParam === "dgx"))
    ) {
      const today = getWIBTime().format("YYYY-MM-DD");
      const statusMingguIni = getCurrentModaStatus(today);
      const pData = jadwalData.praktikumBigData;

      let statusBox = "";
      if (statusMingguIni) {
        statusBox = `
╭─「 🔴 ＳＴＡＴＵＳ  ＭＩＮＧＧＵ  ＩＮＩ 」
│ 🎯 *Moda:* ${statusMingguIni.tipe} • Pertemuan ${statusMingguIni.pertemuan}
│ 🗓️ *Periode:* ${statusMingguIni.rentang}
│ ℹ️ ${statusMingguIni.deskripsi}
${statusMingguIni.link ? `│ 🔗 *Portal Akses:* ${statusMingguIni.link}\n` : ""}╰───────────────────────────\n`;
      }

      let textBigData = `
╔════════════════════════════════════╗
   ✧ ✦  Ｂ Ｉ Ｇ  Ｄ Ａ Ｔ Ａ  ✦ ✧
   « Praktikum Komputasi DGX A-100 »
╚════════════════════════════════════╝

╭─「 💻 ＩＮＦＯＲＭＡＳＩ  ＳＩＳＴＥＭ 」
│ 🏢 *Mata Kuliah:* Praktikum Komputasi Big Data
│ 🖥️ *Hardware:* Supercomputer NVIDIA DGX A-100
│ 🌐 *Portal Resmi:* ${pData.linkDGX}
╰───────────────────────────
${statusBox}
╭─「 🔥 ＭＯＤＡ  １: ＨＡＮＤＳ-ＯＮ 」
│ _Akses langsung ke dalam sistem DGX A-100_
│ 🔗 *Link:* ${pData.modas.handsOn.link}
${pData.modas.handsOn.pertemuan.map(p => `│ ⭔ *Pertemuan ${p.pertemuan}:* ${p.rentang}`).join("\n")}
╰───────────────────────────

╭─「 📖 ＭＯＤＡ  ２: ＳＥＬＦ  ＳＴＵＤＹ 」
│ _Menjalankan script di perangkat lokal via V-Class_
${pData.modas.selfStudy.pertemuan.map(p => `│ ⭔ *Pertemuan ${p.pertemuan}:* ${p.rentang}`).join("\n")}
╰───────────────────────────

╭─「 🏛️ ＪＡＤＷＡＬ  ＫＥＬＡＳ (LAB J323) 」
│ ⭔ *2IA13:* ${pData.jadwalKelas["2IA13"].hari} (Shift ${pData.jadwalKelas["2IA13"].waktu} • 09.30 - 11.30 WIB)
│ ⭔ *2IA14:* ${pData.jadwalKelas["2IA14"].hari} (Shift ${pData.jadwalKelas["2IA14"].waktu} • 14.30 - 16.30 WIB)
│ ⭔ *2IA15:* ${pData.jadwalKelas["2IA15"].hari} (Shift ${pData.jadwalKelas["2IA15"].waktu} • 12.30 - 14.30 WIB)
╰───────────────────────────

${config.footer}
`.trim();

      const bigdataButtons = [
        {
          name: "cta_url",
          buttonParamsJson: {
            display_text: "🌐 Portal DGX A-100",
            url: "https://dgx.gunadarma.ac.id"
          }
        },
        {
          name: "quick_reply",
          buttonParamsJson: {
            display_text: "⏱️ Jadwal Sekarang",
            id: `${config.prefix}jadwal sekarang`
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
          title: "💻 PRAKTIKUM BIG DATA & DGX",
          text: textBigData,
          buttons: bigdataButtons,
          quoted: m
        });
      } catch {
        return await sock.sendMessage(from, { text: textBigData }, { quoted: m });
      }
    }

    // =========================================================================
    // 3. JADWAL PRAKTIKUM LAB INFORMATIKA (.jadwal lab / .jadwal praktikum / .lab)
    // =========================================================================
    if (
      targetClass === "LAB" ||
      targetClass === "ILAB" ||
      targetClass === "PRAKTIKUM" ||
      targetClass === "J322" ||
      targetClass === "J1" ||
      targetClass === "LABONLINE"
    ) {
      const labInfo = jadwalData.praktikumInformatika;
      const subTarget = filterParam
        ? filterParam.toUpperCase()
        : (targetClass !== "LAB" && targetClass !== "ILAB" && targetClass !== "PRAKTIKUM" ? targetClass : null);

      // Cek apakah user ingin melihat ruangan spesifik (J322, J1, ONLINE)
      if (subTarget === "J322" || subTarget === "LABJ322") {
        const roomText = renderLabRoomSchedule("J322");
        const roomButtons = [
          {
            name: "quick_reply",
            buttonParamsJson: {
              display_text: "💻 Lab J1 (Online)",
              id: `${config.prefix}jadwal lab j1`
            }
          },
          {
            name: "quick_reply",
            buttonParamsJson: {
              display_text: "🏫 Lab 2IA13",
              id: `${config.prefix}jadwal lab 2ia13`
            }
          },
          {
            name: "quick_reply",
            buttonParamsJson: {
              display_text: "🔬 Menu Lab",
              id: `${config.prefix}jadwal lab`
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
            title: "🔬 JADWAL LAB J322 (OFFLINE)",
            text: roomText,
            buttons: roomButtons,
            quoted: m
          });
        } catch {
          return await sock.sendMessage(from, { text: roomText }, { quoted: m });
        }
      }

      if (subTarget === "J1" || subTarget === "LABJ1") {
        const roomText = renderLabRoomSchedule("J1");
        const roomButtons = [
          {
            name: "quick_reply",
            buttonParamsJson: {
              display_text: "🔬 Lab J322 (Offline)",
              id: `${config.prefix}jadwal lab j322`
            }
          },
          {
            name: "quick_reply",
            buttonParamsJson: {
              display_text: "🏫 Lab 2IA14",
              id: `${config.prefix}jadwal lab 2ia14`
            }
          },
          {
            name: "quick_reply",
            buttonParamsJson: {
              display_text: "🔬 Menu Lab",
              id: `${config.prefix}jadwal lab`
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
            title: "💻 JADWAL LAB J1 (ONLINE)",
            text: roomText,
            buttons: roomButtons,
            quoted: m
          });
        } catch {
          return await sock.sendMessage(from, { text: roomText }, { quoted: m });
        }
      }

      if (subTarget === "ONLINE" || subTarget === "LABONLINE") {
        const roomText = renderLabRoomSchedule("ONLINE");
        const roomButtons = [
          {
            name: "quick_reply",
            buttonParamsJson: {
              display_text: "🔬 Lab J322 (Offline)",
              id: `${config.prefix}jadwal lab j322`
            }
          },
          {
            name: "quick_reply",
            buttonParamsJson: {
              display_text: "💻 Lab J1 (Online)",
              id: `${config.prefix}jadwal lab j1`
            }
          },
          {
            name: "quick_reply",
            buttonParamsJson: {
              display_text: "🔬 Menu Lab",
              id: `${config.prefix}jadwal lab`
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
            title: "🌐 JADWAL LAB ONLINE",
            text: roomText,
            buttons: roomButtons,
            quoted: m
          });
        } catch {
          return await sock.sendMessage(from, { text: roomText }, { quoted: m });
        }
      }

      // Cek apakah user ingin melihat praktikum untuk kelas tertentu (misal: .jadwal lab 2ia13, .jadwal lab 3ia16)
      if (subTarget && labInfo.jadwalKelas[subTarget]) {
        const classText = renderLabClassSchedule(subTarget);
        const classLabButtons = [
          {
            name: "quick_reply",
            buttonParamsJson: {
              display_text: `🏫 Jadwal Kuliah ${subTarget}`,
              id: `${config.prefix}jadwal ${subTarget.toLowerCase()}`
            }
          },
          {
            name: "quick_reply",
            buttonParamsJson: {
              display_text: "🔬 Menu Lab",
              id: `${config.prefix}jadwal lab`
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
            title: `🔬 JADWAL LAB ${subTarget}`,
            text: classText,
            buttons: classLabButtons,
            quoted: m
          });
        } catch {
          return await sock.sendMessage(from, { text: classText }, { quoted: m });
        }
      }

      // Menu Utama Jadwal Praktikum Lab
      const textLabMenu = `
╔════════════════════════════════════╗
   ✧ ✦  Ｊ Ａ Ｄ Ｗ Ａ Ｌ  Ｌ Ａ Ｂ  ✦ ✧
   « Laboratorium Informatika UG »
╚════════════════════════════════════╝

╭─「 🏛️ ＩＮＦＯＲＭＡＳＩ  ＳＥＭＥＳＴＥＲ 」
│ 🎓 *Semester:* ${jadwalData.semester}
│ 🏢 *Penyelenggara:* ${labInfo.institusi}
│ 🗓️ *Periode I (Mulai 12 Okt 2026):*
│     _PAP1, PAP3A, PAP3B, AP, DKP, RPL2, IMK,_
│     _PTKI, SD, OSK, JK, PAA, TK, GK_
│ 🗓️ *Periode II (Mulai 16 Nov 2026):*
│     _PW, MI1, PSD, KA, SBD1_
╰───────────────────────────

╭─「 🏛️ ＲＩＮＣＩＡＮ  ＫＥＬＡＳ  ＵＴＡＭＡ 」
│ ⭔ *2IA13:*
│   ├ Senin Sh.1 (07.30 - 09.30) : SD (Lab J1 Online)
│   ├ Kamis Sh.1 (07.30 - 09.30) : PAP2A (Lab J322 Offline)
│   ├ Kamis Sh.4 (13.30 - 15.30) : PAP2B (Lab J322 Offline)
│   └ Jum'at Sh.5 (15.30 - 17.30) : (I) OSK / (II) PSD (Lab J1 Online)
│
│ ⭔ *2IA14:*
│   ├ Rabu Sh.2 (09.30 - 11.30) : PAP3A (Lab J322 Offline)
│   ├ Rabu Sh.4 (13.30 - 15.30) : PAP3B (Lab J322 Offline)
│   ├ Jum'at Sh.1 (07.30 - 09.30) : SD (Lab J1 Online)
│   └ Sabtu Sh.4 (13.30 - 15.30) : (I) OSK / (II) PSD (Lab J1 Online)
│
│ ⭔ *2IA15:*
│   ├ Senin Sh.5 (15.30 - 17.30) : SD (Lab J1 Online)
│   ├ Selasa Sh.1 (07.30 - 09.30) : PAP3A (Lab J322 Offline)
│   ├ Selasa Sh.3 (11.30 - 13.30) : PAP3B (Lab J322 Offline)
│   └ Sabtu Sh.1 (07.30 - 09.30) : (I) OSK / (II) PSD (Lab J1 Online)
╰───────────────────────────

╭─「 📍 ＪＡＤＷＡＬ  ＰＥＲ  ＲＵＡＮＧＡＮ 」
│ ⭔ *${config.prefix}jadwal lab j322*
│     › _Tabel lengkap LAB J322 (Offline)_
│ ⭔ *${config.prefix}jadwal lab j1*
│     › _Tabel lengkap LAB J1 (Online)_
│ ⭔ *${config.prefix}jadwal lab online*
│     › _Tabel lengkap LAB ONLINE_
╰───────────────────────────

╭─「 ⚡ ＰＥＲＩＮＴＡＨ  ＣＥＰＡＴ  ＬＡＢ 」
│ ⭔ *${config.prefix}jadwal lab 2ia13*  › _Detail Lab 2IA13_
│ ⭔ *${config.prefix}jadwal lab 2ia14*  › _Detail Lab 2IA14_
│ ⭔ *${config.prefix}jadwal lab 2ia15*  › _Detail Lab 2IA15_
│ ⭔ *${config.prefix}jadwal lab <kelas>* › _Cek kelas lain (3ia16, 4ia20, dll)_
│ ⭔ *${config.prefix}jadwal bigdata*   › _Praktikum Big Data DGX_
│ ⭔ *${config.prefix}jadwal lepkom*   › _Jadwal kursus LEPKOM (Web Programming)_
╰───────────────────────────

${config.footer}
`.trim();

      const labButtons = [
        {
          name: "quick_reply",
          buttonParamsJson: {
            display_text: "🔬 Lab J322 (Offline)",
            id: `${config.prefix}jadwal lab j322`
          }
        },
        {
          name: "quick_reply",
          buttonParamsJson: {
            display_text: "💻 Lab J1 (Online)",
            id: `${config.prefix}jadwal lab j1`
          }
        },
        {
          name: "quick_reply",
          buttonParamsJson: {
            display_text: "🏫 Lab 2IA13",
            id: `${config.prefix}jadwal lab 2ia13`
          }
        },
        {
          name: "quick_reply",
          buttonParamsJson: {
            display_text: "🏫 Lab 2IA14",
            id: `${config.prefix}jadwal lab 2ia14`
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
          title: "🔬 PRAKTIKUM LAB INFORMATIKA",
          text: textLabMenu,
          buttons: labButtons,
          quoted: m
        });
      } catch {
        return await sock.sendMessage(from, { text: textLabMenu }, { quoted: m });
      }
    }

    // =========================================================================
    // 3b. JADWAL KURSUS LEPKOM (.jadwal lepkom / .lepkom)
    // =========================================================================
    if (targetClass === "LEPKOM") {
      const lepkom = jadwalData.lepkom;
      const subTarget = filterParam ? filterParam.toUpperCase() : null;

      // Detail kursus untuk kelas tertentu (misal: .jadwal lepkom 2ia13)
      if (subTarget && lepkom && lepkom.jadwalKelas[subTarget]) {
        const classText = renderLepkomClassSchedule(subTarget);
        const classLepkomButtons = [
          {
            name: "quick_reply",
            buttonParamsJson: {
              display_text: "🏫 Jadwal Kuliah " + subTarget,
              id: `${config.prefix}jadwal ${subTarget.toLowerCase()}`
            }
          },
          {
            name: "quick_reply",
            buttonParamsJson: {
              display_text: "📚 Menu LEPKOM",
              id: `${config.prefix}jadwal lepkom`
            }
          },
          {
            name: "quick_reply",
            buttonParamsJson: {
              display_text: "🔬 Menu Lab",
              id: `${config.prefix}jadwal lab`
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
            title: `📚 JADWAL LEPKOM ${subTarget}`,
            text: classText,
            buttons: classLepkomButtons,
            quoted: m
          });
        } catch {
          return await sock.sendMessage(from, { text: classText }, { quoted: m });
        }
      }

      // Menu Utama Jadwal Kursus LEPKOM
      // Dikelompokkan per mata kursus biar tidak berulang: nama kursus
      // tampil sekali, tiap kelas cukup satu baris ringkas.
      const kelasLines = (() => {
        if (!lepkom) return "│ _Data kursus LEPKOM belum tersedia._";
        const byCourse = {};
        Object.entries(lepkom.jadwalKelas).forEach(([cls, items]) => {
          items.forEach(it => {
            (byCourse[it.kursus] = byCourse[it.kursus] || []).push({ cls, ...it });
          });
        });
        return Object.entries(byCourse).map(([kursus, arr]) => {
          const head = `│ 📖 *${kursus}*`;
          const lines = arr.map(e =>
            `│ ⭔ *${e.cls}:* ${e.hari} • Sesi ${e.sesi} (${e.jam}) • R. ${e.ruang}, ${e.lokasi}`
          ).join("\n");
          return `${head}\n${lines}`;
        }).join("\n│\n");
      })();

      const textLepkomMenu = `
╔════════════════════════════════════╗
   ✧ ✦  Ｊ Ａ Ｄ Ｗ Ａ Ｌ  Ｌ Ｅ Ｐ Ｋ Ｏ Ｍ  ✦ ✧
   « Kursus LEPKOM UG »
╚════════════════════════════════════╝

╭─「 🏛️ ＩＮＦＯＲＭＡＳＩ  ＳＥＭＥＳＴＥＲ 」
│ 🎓 *Semester:* ${lepkom ? lepkom.semester : "PTA 2026/2027"}
│ 🏢 *Penyelenggara:* ${lepkom ? lepkom.institusi : "LEPKOM Universitas Gunadarma"}
│ 🔄 *Data diperbarui:* ${lepkom ? lepkom.diperbarui : "-"} (sumber: vm.lepkom.gunadarma.ac.id)
╰───────────────────────────

╭─「 💻 ＫＵＲＳＵＳ  ＰＥＲ  ＫＥＬＡＳ 」
${kelasLines}
╰───────────────────────────

╭─「 ⏰ ＳＥＳＩ  ＫＵＲＳＵＳ (SENIN-KAMIS, SABTU) 」
│ ⭔ *Sesi 0* : 07.30 - 10.00 WIB
│ ⭔ *Sesi 1* : 10.00 - 12.30 WIB
│ ⭔ *Sesi 2* : 13.00 - 15.30 WIB
│ ⭔ *Sesi 3* : 15.45 - 18.15 WIB
│ ⭔ *Sesi 4* : 18.30 - 21.00 WIB
╰───────────────────────────

╭─「 ⚡ ＰＥＲＩＮＴＡＨ  ＣＥＰＡＴ  ＬＥＰＫＯＭ 」
│ ⭔ *${config.prefix}jadwal lepkom 2ia13*  › _Detail kursus 2IA13_
│ ⭔ *${config.prefix}jadwal lepkom 2ia14*  › _Detail kursus 2IA14_
│ ⭔ *${config.prefix}jadwal lepkom 2ia15*  › _Detail kursus 2IA15_
╰───────────────────────────

${config.footer}
`.trim();

      const lepkomButtons = [
        {
          name: "quick_reply",
          buttonParamsJson: {
            display_text: "📚 LEPKOM 2IA13",
            id: `${config.prefix}jadwal lepkom 2ia13`
          }
        },
        {
          name: "quick_reply",
          buttonParamsJson: {
            display_text: "📚 LEPKOM 2IA14",
            id: `${config.prefix}jadwal lepkom 2ia14`
          }
        },
        {
          name: "quick_reply",
          buttonParamsJson: {
            display_text: "📚 LEPKOM 2IA15",
            id: `${config.prefix}jadwal lepkom 2ia15`
          }
        },
        {
          name: "quick_reply",
          buttonParamsJson: {
            display_text: "🔬 Menu Lab",
            id: `${config.prefix}jadwal lab`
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
          title: "📚 JADWAL KURSUS LEPKOM",
          text: textLepkomMenu,
          buttons: lepkomButtons,
          quoted: m
        });
      } catch {
        return await sock.sendMessage(from, { text: textLepkomMenu }, { quoted: m });
      }
    }

    // =========================================================================
    // 4. TABEL SHIFT JAM KULIAH (.jadwal jam / .jadwal shift)
    // =========================================================================
    if (targetClass === "JAM" || targetClass === "SHIFT") {
      let shiftText = `
╔════════════════════════════════════╗
   ✧ ✦  Ｊ Ａ Ｍ  Ｓ Ｈ Ｉ Ｆ Ｔ  ✦ ✧
   « Tabel Waktu Perkuliahan UG »
╚════════════════════════════════════╝

╭─「 ⏰ ＳＨＩＦＴ  ＫＵＬＩＡＨ  ＴＥＯＲＩ 」
${Object.entries(jadwalData.jamKuliah).map(([shift, jam]) => `│ ⭔ *Shift ${String(shift).padStart(2, "0")}* : ${jam} WIB`).join("\n")}
╰───────────────────────────

╭─「 🔬 ＳＨＩＦＴ  ＰＲＡＫＴＩＫＵＭ  ＬＡＢ 」
│ ⭔ *Shift Lab 1* : 07.30 - 09.30 WIB (Shift Kuliah 1/2)
│ ⭔ *Shift Lab 2* : 09.30 - 11.30 WIB (Shift Kuliah 3/4)
│ ⭔ *Shift Lab 3* : 11.30 - 13.30 WIB (Shift Kuliah 5/6)
│ ⭔ *Shift Lab 4* : 13.30 - 15.30 WIB (Shift Kuliah 7/8)
│ ⭔ *Shift Lab 5* : 15.30 - 17.30 WIB (Shift Kuliah 9/10)
╰───────────────────────────

${config.footer}
`.trim();

      const shiftButtons = [
        {
          name: "quick_reply",
          buttonParamsJson: {
            display_text: "⏱️ Kuliah Sekarang",
            id: `${config.prefix}jadwal sekarang`
          }
        },
        {
          name: "quick_reply",
          buttonParamsJson: {
            display_text: "🏫 Jadwal 2IA13",
            id: `${config.prefix}jadwal 2ia13`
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
          title: "⏰ TABEL SHIFT KULIAH & LAB",
          text: shiftText,
          buttons: shiftButtons,
          quoted: m
        });
      } catch {
        return await sock.sendMessage(from, { text: shiftText }, { quoted: m });
      }
    }

    // =========================================================================
    // 5. JADWAL LAB UNTUK KELAS LUAR (3IA16 - 3IA20, 4IA19 - 4IA24, 1IA10, DLL)
    // =========================================================================
    const labClasses = jadwalData.praktikumInformatika.jadwalKelas;
    if (targetClass && !availableClasses.includes(targetClass) && labClasses[targetClass]) {
      const classLabText = renderLabClassSchedule(targetClass);
      const outerLabButtons = [
        {
          name: "quick_reply",
          buttonParamsJson: {
            display_text: "🔬 Menu Lab",
            id: `${config.prefix}jadwal lab`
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
          title: `🔬 JADWAL LAB ${targetClass}`,
          text: classLabText,
          buttons: outerLabButtons,
          quoted: m
        });
      } catch {
        return await sock.sendMessage(from, { text: classLabText }, { quoted: m });
      }
    }

    // =========================================================================
    // 6. MENU UTAMA JADWAL (NAVIGASI)
    // =========================================================================
    if (!targetClass || !availableClasses.includes(targetClass)) {
      const today = getHariIndoFromOffset(0);
      const todayISO = getWIBTime().format("YYYY-MM-DD");
      const currentModa = getCurrentModaStatus(todayISO);

      let text = `
╔════════════════════════════════════╗
   ✧ ✦  Ｊ Ａ Ｄ Ｗ Ａ Ｌ  ✦ ✧
   « Portal Jadwal Kuliah & Lab UG »
╚════════════════════════════════════╝

╭─「 🏛️ ＳＴＡＴＵＳ  ＡＫＡＤＥＭＩＫ 」
│ 🎓 *Semester:* ${jadwalData.semester}
│ 🗓️ *Berlaku:* ${jadwalData.berlakuMulai}
│ 📅 *Hari Ini:* ${today.nama}, ${today.tanggalStr}
${currentModa ? `│ 💻 *Big Data:* ${currentModa.tipe} • P${currentModa.pertemuan}\n` : ""}│ 🔬 *Praktikum Lab:* Mulai 12 Okt 2026 (Periode I)
╰───────────────────────────

╭─「 🏫 ＰＩＬＩＨＡＮ  ＫＥＬＡＳ  ＵＴＡＭＡ 」
${availableClasses.map(c => `│ ⭔ *${config.prefix}jadwal ${c.toLowerCase()}* › _Jadwal Kuliah & Lab ${c}_`).join("\n")}
╰───────────────────────────

╭─「 🔬 ＬＡＢＯＲＡＴＯＲＩＵＭ  ＩＮＦＯＲＭＡＴＩＫＡ 」
│ ⭔ *${config.prefix}jadwal lab*
│     › _Menu utama praktikum Lab Informatika Gunadarma_
│ ⭔ *${config.prefix}jadwal lab j322*
│     › _Tabel jadwal LAB J322 (Offline)_
│ ⭔ *${config.prefix}jadwal lab j1*
│     › _Tabel jadwal LAB J1 (Online)_
│ ⭔ *${config.prefix}jadwal lab online*
│     › _Tabel jadwal LAB ONLINE_
│ ⭔ *${config.prefix}jadwal bigdata*
│     › _Jadwal DGX A-100 & Self Study Big Data_
╰───────────────────────────

╭─「 📚 ＫＵＲＳＵＳ  ＬＥＰＫＯＭ 」
│ ⭔ *${config.prefix}jadwal lepkom*
│     › _Menu utama kursus LEPKOM (Web Programming)_
│ ⭔ *${config.prefix}jadwal lepkom 2ia13*
│     › _Kursus LEPKOM 2IA13: Senin Sesi 3 (15.45-18.15)_
│ ⭔ *${config.prefix}jadwal lepkom 2ia14*
│     › _Kursus LEPKOM 2IA14: Senin Sesi 0 (07.30-10.00)_
│ ⭔ *${config.prefix}jadwal lepkom 2ia15*
│     › _Kursus LEPKOM 2IA15: Senin Sesi 0 (07.30-10.00)_
╰───────────────────────────

╭─「 ⚡ ＰＥＲＩＮＴＡＨ  ＣＥＰＡＴ 」
│ ⭔ *${config.prefix}jadwal sekarang*
│     › _Cek kuliah aktif jam ini & matkul berikutnya_
│ ⭔ *${config.prefix}jadwal 2ia13 hari ini*
│     › _Jadwal kelas 2IA13 hari ini_
│ ⭔ *${config.prefix}jadwal 2ia14 besok*
│     › _Jadwal kelas 2IA14 besok_
│ ⭔ *${config.prefix}jadwal 2ia15 kamis*
│     › _Jadwal kelas 2IA15 di hari Kamis_
│ ⭔ *${config.prefix}jadwal jam*
│     › _Tabel shift jam perkuliahan & lab_
╰───────────────────────────

${config.footer}
`.trim();

      const jadwalButtons = [
        {
          name: "single_select",
          buttonParamsJson: {
            title: "📋 PILIH JADWAL SPESIFIK",
            sections: [
              {
                title: "🏫 Jadwal Kelas Utama",
                rows: [
                  {
                    header: "2IA13",
                    title: "Jadwal Lengkap 2IA13",
                    description: "Lihat seluruh mata kuliah & praktikum 2IA13",
                    id: `${config.prefix}jadwal 2ia13`
                  },
                  {
                    header: "2IA14",
                    title: "Jadwal Lengkap 2IA14",
                    description: "Lihat seluruh mata kuliah & praktikum 2IA14",
                    id: `${config.prefix}jadwal 2ia14`
                  },
                  {
                    header: "2IA15",
                    title: "Jadwal Lengkap 2IA15",
                    description: "Lihat seluruh mata kuliah & praktikum 2IA15",
                    id: `${config.prefix}jadwal 2ia15`
                  }
                ]
              },
              {
                title: "🔬 Praktikum Lab Informatika",
                rows: [
                  {
                    header: "Menu Lab",
                    title: "Jadwal Praktikum Lengkap",
                    description: "Rincian Lab J322, J1, & Online",
                    id: `${config.prefix}jadwal lab`
                  },
                  {
                    header: "Lab J322",
                    title: "Jadwal Lab J322 (Offline)",
                    description: "Praktikum tatap muka Kampus J3 Kalimalang",
                    id: `${config.prefix}jadwal lab j322`
                  },
                  {
                    header: "Lab J1",
                    title: "Jadwal Lab J1 (Online)",
                    description: "Praktikum daring Lab J1",
                    id: `${config.prefix}jadwal lab j1`
                  },
                  {
                    header: "Big Data DGX",
                    title: "Praktikum Big Data",
                    description: "Status Hands-On DGX A-100 vs Self-Study",
                    id: `${config.prefix}jadwal bigdata`
                  }
                ]
              },
              {
                title: "📚 Kursus LEPKOM",
                rows: [
                  {
                    header: "LEPKOM 2IA13",
                    title: "Kursus LEPKOM 2IA13",
                    description: "Web Programming, Senin Sesi 3 (15.45-18.15)",
                    id: `${config.prefix}jadwal lepkom 2ia13`
                  },
                  {
                    header: "LEPKOM 2IA14",
                    title: "Kursus LEPKOM 2IA14",
                    description: "Web Programming, Senin Sesi 0 (07.30-10.00)",
                    id: `${config.prefix}jadwal lepkom 2ia14`
                  },
                  {
                    header: "LEPKOM 2IA15",
                    title: "Kursus LEPKOM 2IA15",
                    description: "Web Programming, Senin Sesi 0 (07.30-10.00)",
                    id: `${config.prefix}jadwal lepkom 2ia15`
                  }
                ]
              }
            ]
          }
        },
        {
          name: "quick_reply",
          buttonParamsJson: {
            display_text: "⏱️ Kuliah Sekarang",
            id: `${config.prefix}jadwal sekarang`
          }
        },
        {
          name: "quick_reply",
          buttonParamsJson: {
            display_text: "🏫 Kelas 2IA13",
            id: `${config.prefix}jadwal 2ia13`
          }
        },
        {
          name: "quick_reply",
          buttonParamsJson: {
            display_text: "🏫 Kelas 2IA14",
            id: `${config.prefix}jadwal 2ia14`
          }
        },
        {
          name: "quick_reply",
          buttonParamsJson: {
            display_text: "🔬 Jadwal Lab",
            id: `${config.prefix}jadwal lab`
          }
        },
        {
          name: "quick_reply",
          buttonParamsJson: {
            display_text: "📚 LEPKOM",
            id: `${config.prefix}jadwal lepkom`
          }
        }
      ];

      try {
        return await sendInteractiveButtons(sock, from, {
          title: "📚 JADWAL PERKULIAHAN UG",
          text,
          footer: `${config.footer} • Klik pilihan kelas di bawah ya!`,
          buttons: jadwalButtons,
          quoted: m
        });
      } catch (errBtn) {
        console.warn("Gagal kirim jadwal via interactive buttons, kirim pesan teks:", errBtn.message);
        return await sock.sendMessage(from, { text }, { quoted: m });
      }
    }

    // =========================================================================
    // 7. JADWAL KELAS SPESIFIK (2IA13, 2IA14, 2IA15 DENGAN FILTER HARI)
    // =========================================================================
    const classItems = jadwalData.classes[targetClass];

    let dayFilter = null;
    let titleContext = `Lengkap Mingguan`;

    if (filterParam) {
      if (filterParam === "hariini" || filterParam === "today" || filterParam === "hari-ini" || filterParam === "ini") {
        const today = getHariIndoFromOffset(0);
        dayFilter = today.nama.toLowerCase();
        titleContext = `Hari Ini (${today.nama}, ${today.tanggalStr})`;
      } else if (filterParam === "besok" || filterParam === "tomorrow") {
        const tomorrow = getHariIndoFromOffset(1);
        dayFilter = tomorrow.nama.toLowerCase();
        titleContext = `Besok (${tomorrow.nama}, ${tomorrow.tanggalStr})`;
      } else {
        const validDays = ["senin", "selasa", "rabu", "kamis", "jumat", "jum'at", "sabtu", "minggu"];
        if (validDays.includes(filterParam)) {
          dayFilter = filterParam === "jumat" ? "jum'at" : filterParam;
          titleContext = `Hari ${filterParam.toUpperCase()}`;
        }
      }
    }

    let filteredItems = classItems;
    if (dayFilter) {
      filteredItems = classItems.filter(item => {
        const itemHari = item.hari.toLowerCase().replace("'", "");
        const cleanFilter = dayFilter.replace("'", "");
        return itemHari === cleanFilter;
      });

      if (filteredItems.length === 0) {
        const noScheduleText = `
╔════════════════════════════════════╗
   ✧ ✦  Ｊ Ａ Ｄ Ｗ Ａ Ｌ  ✦ ✧
   « Kelas ${targetClass} »
╚════════════════════════════════════╝

╭─「 📅 ＦＩＬＴＥＲ  ＨＡＲＩ 」
│ Tampilan: ${titleContext}
╰───────────────────────────

🎉 *Tidak ada jadwal perkuliahan atau praktikum untuk hari ini / yang dipilih.*
Nikmati waktu libur atau belajar mandiri ya! 👍

💡 _Ketik *${config.prefix}jadwal ${targetClass.toLowerCase()}* untuk melihat seluruh jadwal mingguan._

${config.footer}
`.trim();

        const noSchedButtons = [
          {
            name: "quick_reply",
            buttonParamsJson: {
              display_text: `🏫 Jadwal Lengkap ${targetClass}`,
              id: `${config.prefix}jadwal ${targetClass.toLowerCase()}`
            }
          },
          {
            name: "quick_reply",
            buttonParamsJson: {
              display_text: "⏱️ Kuliah Sekarang",
              id: `${config.prefix}jadwal sekarang`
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
            title: `🎉 TIDAK ADA JADWAL (${targetClass})`,
            text: noScheduleText,
            buttons: noSchedButtons,
            quoted: m
          });
        } catch {
          return await sock.sendMessage(from, { text: noScheduleText }, { quoted: m });
        }
      }
    }

    // Kelompokkan per hari dan urutkan kronologis berdasarkan shift
    const daysOrder = ["Senin", "Selasa", "Rabu", "Kamis", "Jum'at", "Sabtu"];
    const grouped = {};

    filteredItems.forEach(item => {
      if (!grouped[item.hari]) grouped[item.hari] = [];
      grouped[item.hari].push(item);
    });

    // Urutkan tiap hari secara kronologis
    Object.keys(grouped).forEach(hari => {
      grouped[hari].sort((a, b) => {
        const parseStart = (w) => {
          if (!w || w === "-") return 9999;
          const s = String(w).split("/")[0].trim();
          return parseInt(s) || 9999;
        };
        return parseStart(a.waktu) - parseStart(b.waktu);
      });
    });

    let output = `
╔════════════════════════════════════╗
   ✧ ✦  Ｊ Ａ Ｄ Ｗ Ａ Ｌ  Ｋ Ｅ Ｌ Ａ Ｓ  ✦ ✧
   « Kelas ${targetClass} • ${jadwalData.semester} »
╚════════════════════════════════════╝

╭─「 🔍 ＩＮＦＯ  ＴＡＭＰＩＬＡＮ 」
│ 🏛️ *Kelas:* ${targetClass}
│ 🗓️ *Berlaku Kuliah:* ${jadwalData.berlakuMulai}
│ 🔬 *Praktikum Lab:* Mulai 12 Okt 2026
│ 📌 *Filter:* ${titleContext}
╰───────────────────────────\n\n`;

    const keysToDisplay = daysOrder.filter(d => grouped[d]);

    keysToDisplay.forEach(hari => {
      output += `📅 *HARI ${hari.toUpperCase()}*\n`;
      output += `──────────────────────\n`;
      grouped[hari].forEach(matkul => {
        output += formatCardJadwal(matkul, jadwalData.jamKuliah) + "\n\n";
      });
    });

    output += `💡 _Ketik *${config.prefix}jadwal lab* untuk jadwal laboratorium lengkap._\n`;
    output += `${config.footer}`;

    const classButtons = [
      {
        name: "quick_reply",
        buttonParamsJson: {
          display_text: "⏱️ Kuliah Hari Ini",
          id: `${config.prefix}jadwal ${targetClass.toLowerCase()} hari ini`
        }
      },
      {
        name: "quick_reply",
        buttonParamsJson: {
          display_text: "⚡ Kuliah Besok",
          id: `${config.prefix}jadwal ${targetClass.toLowerCase()} besok`
        }
      },
      {
        name: "quick_reply",
        buttonParamsJson: {
          display_text: "🔬 Jadwal Lab",
          id: `${config.prefix}jadwal lab ${targetClass.toLowerCase()}`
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
      await sendInteractiveButtons(sock, from, {
        title: `🏛️ JADWAL KELAS ${targetClass}`,
        text: output.trim(),
        buttons: classButtons,
        quoted: m
      });
    } catch {
      await sock.sendMessage(from, { text: output.trim() }, { quoted: m });
    }
  }
};
