const config = require("../../config");
const {
  setTargetNotif,
  disableTargetNotif,
  getTargetNotif,
  isGlobalEnabled,
  setGlobalEnabled
} = require("../database/notifManager");
const { invalidateGroupCache } = require("../services/notificationService");
const { sendInteractiveButtons } = require("../utils/buttonHelper");

module.exports = {
  name: "notif",
  aliases: ["reminder", "autonotif", "notifikasi"],
  description: "Informasi dan pengaturan auto-notifikasi jadwal perkuliahan di grup",
  execute: async ({ sock, from, m, args, isGroup, groupName, isOwner }) => {
    // Hanya owner (Kak Musa) yang boleh mengubah pengaturan auto-notif.
    const needOwner = async () => {
      if (isOwner) return true;
      await sock.sendMessage(from, { text: "🔒 Fitur ini khusus owner ya. Hanya Kak Musa yang bisa mengatur auto-notif." }, { quoted: m });
      return false;
    };

    const action = args[0] ? args[0].toLowerCase() : "status";
    const targetClass = args[1] ? args[1].toUpperCase() : null;

    if (!isGroup) {
      const pcNoticeText = `
╔════════════════════════════════════╗
   ✧ ✦  Ａ Ｕ Ｔ Ｏ  Ｎ Ｏ Ｔ Ｉ Ｆ  ✦ ✧
╚════════════════════════════════════╝

╭─「 ℹ️ ＫＨＵＳＵＳ  ＧＲＵＰ 」
│ Sistem auto notifikasi jadwal kuliah Claryn
│ disetel khusus untuk grup WhatsApp agar tidak
│ memenuhi obrolan pribadi Anda.
╰───────────────────────────

${isGlobalEnabled() ? "Notifikasi sudah **AUTO ON** di setiap grup tempat Claryn berada! ✨" : "Auto-notif grup saat ini **MATI** 🔴 — hanya Kak Musa yang bisa mengaktifkannya lagi."}

${config.footer}
`.trim();

      const pcButtons = [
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
            display_text: "🏫 Jadwal Kuliah",
            id: `${config.prefix}jadwal`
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
          title: "🔔 AUTO NOTIFIKASI KULIAH",
          text: pcNoticeText,
          buttons: pcButtons,
          quoted: m
        });
      } catch {
        return await sock.sendMessage(from, { text: pcNoticeText }, { quoted: m });
      }
    }

    // Setel kelas spesifik untuk grup ini jika diinginkan (owner-only)
    if (action === "kelas" || action === "set" || (["2IA13", "2IA14", "2IA15", "ALL"].includes(action.toUpperCase()))) {
      if (!(await needOwner())) return;
      const chosenClass = (targetClass || action).toUpperCase();
      const validClasses = ["2IA13", "2IA14", "2IA15", "ALL"];

      if (!validClasses.includes(chosenClass)) {
        return await sock.sendMessage(
          from,
          {
            text: `⚠️ *Pilihan Kelas Valid:* 2IA13, 2IA14, 2IA15, atau ALL.\nContoh: *${config.prefix}notif kelas 2ia13*`
          },
          { quoted: m }
        );
      }

      setTargetNotif(from, chosenClass, `Grup: ${groupName}`, true);
      try { invalidateGroupCache(); } catch (_) {}

      const updateText = `
╔════════════════════════════════════╗
   ✧ ✦  Ａ Ｕ Ｔ Ｏ  Ｎ Ｏ Ｔ Ｉ Ｆ  ✦ ✧
   « Konfigurasi Kelas Diperbarui »
╚════════════════════════════════════╝

╭─「 🔔 ＳＴＡＴＵＳ  ＮＯＴＩＦＩＫＡＳＩ 」
│ 🌸 *Status:* AUTO ON (Aktif Otomatis) 🟢
│ 🏫 *Target Kelas:* ${chosenClass}
│ 🏷️ *Grup:* ${groupName}
╰───────────────────────────

╭─「 ⏱️ ３  ＣＨＥＣＫＰＯＩＮＴ 」
│ 1. ⏰ H-30 Menit sebelum jam kuliah
│ 2. ⏳ H-15 Menit persiapan kuliah
│ 3. 🔔 Tepat waktu saat kuliah dimulai
╰───────────────────────────

Claryn akan otomatis mengirimkan pengingat untuk jadwal kelas **${chosenClass}** di grup ini! ✨

${config.footer}
`.trim();

      const updateButtons = [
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
            display_text: "🔔 Status Notif",
            id: `${config.prefix}notif`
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
          title: "🔔 NOTIFIKASI KELAS DISIMPAN",
          text: updateText,
          buttons: updateButtons,
          quoted: m
        });
      } catch {
        return await sock.sendMessage(from, { text: updateText }, { quoted: m });
      }
    }

    // Matikan SEMUA auto-notif (saklar master, owner-only)
    if (action === "off") {
      if (!(await needOwner())) return;
      setGlobalEnabled(false);
      try { invalidateGroupCache(); } catch (_) {}
      const offText = `
╔════════════════════════════════════╗
   ✧ ✦  Ａ Ｕ Ｔ Ｏ  Ｎ Ｏ Ｔ Ｉ Ｆ  ✦ ✧
╚════════════════════════════════════╝

╭─「 🔴 ＳＴＡＴＵＳ: ＭＡＴＩ  ＧＬＯＢＡＬ 」
│ Auto-notif dimatikan untuk SEMUA grup.
│ Tidak ada pengingat kuliah yang dikirim
│ sampai Kak Musa menyalakannya lagi.
╰───────────────────────────

💡 _Hanya owner yang bisa mengaktifkan lagi: *${config.prefix}notif on*._

${config.footer}
`.trim();

      const offButtons = [
        {
          name: "quick_reply",
          buttonParamsJson: {
            display_text: "🔔 Aktifkan Lagi",
            id: `${config.prefix}notif on`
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
          title: "🔕 AUTO NOTIF DIMATIKAN",
          text: offText,
          buttons: offButtons,
          quoted: m
        });
      } catch {
        return await sock.sendMessage(from, { text: offText }, { quoted: m });
      }
    }

    // Bisukan di grup ini saja (boleh siapa saja)
    if (action === "mute") {
      disableTargetNotif(from);
      try { invalidateGroupCache(); } catch (_) {}
      const muteText = `
╔════════════════════════════════════╗
   ✧ ✦  Ａ Ｕ Ｔ Ｏ  Ｎ Ｏ Ｔ Ｉ Ｆ  ✦ ✧
╚════════════════════════════════════╝

╭─「 🔴 ＳＴＡＴＵＳ: ＤＩＢＩＳＵＫＡＮ 」
│ Claryn tidak akan mengirimkan pengingat
│ jadwal kuliah otomatis di grup ini.
╰───────────────────────────

💡 _Ketik *${config.prefix}notif on* untuk mengaktifkannya kembali._

${config.footer}
`.trim();

      const muteButtons = [
        {
          name: "quick_reply",
          buttonParamsJson: {
            display_text: "🔔 Aktifkan Kembali",
            id: `${config.prefix}notif on`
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
          title: "🔕 NOTIFIKASI DIBISUKAN",
          text: muteText,
          buttons: muteButtons,
          quoted: m
        });
      } catch {
        return await sock.sendMessage(from, { text: muteText }, { quoted: m });
      }
    }

    if (action === "on") {
      // Saklar master mati: hanya owner yang boleh menyalakan lagi.
      // Kalau master sudah nyala, siapa saja boleh mengaktifkan lagi grupnya.
      if (!isGlobalEnabled()) {
        if (!(await needOwner())) return;
        setGlobalEnabled(true);
      }
      setTargetNotif(from, "ALL", `Grup: ${groupName}`, true);
      try { invalidateGroupCache(); } catch (_) {}
      const onText = `
╔════════════════════════════════════╗
   ✧ ✦  Ａ Ｕ Ｔ Ｏ  Ｎ Ｏ Ｔ Ｉ Ｆ  ✦ ✧
╚════════════════════════════════════╝

╭─「 🟢 ＳＴＡＴＵＳ: ＡＫＴＩＦ 」
│ Claryn akan mengirim pengingat jadwal
│ kuliah otomatis di 3 checkpoint waktu
│ (H-30m, H-15m, dan tepat waktu).
╰───────────────────────────

${config.footer}
`.trim();

      const onButtons = [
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
            display_text: "🔕 Bisukan Grup Ini",
            id: `${config.prefix}notif mute`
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
          title: "🔔 NOTIFIKASI DIAKTIFKAN",
          text: onText,
          buttons: onButtons,
          quoted: m
        });
      } catch {
        return await sock.sendMessage(from, { text: onText }, { quoted: m });
      }
    }

    // Default: Status Info
    const currentSetting = getTargetNotif(from);
    const isMuted = currentSetting && currentSetting.enabled === false;
    const globalOn = isGlobalEnabled();
    const currentClass = currentSetting?.className || "Deteksi Otomatis / Sesuai Grup";
    const statusLabel = !globalOn ? "MATI (global) 🔴" : (isMuted ? "DIBISUKAN DI GRUP INI 🔴" : "AUTO ON (Aktif Otomatis) 🟢");

    const infoText = `
╔════════════════════════════════════╗
   ✧ ✦  Ａ Ｕ Ｔ Ｏ  Ｎ Ｏ Ｔ Ｉ Ｆ  ✦ ✧
   « Sistem Pengingat Kuliah Claryn »
╚════════════════════════════════════╝

╭─「 🔔 ＳＴＡＴＵＳ  ＧＲＵＰ 」
│ 🌸 *Status:* ${statusLabel}
│ 🏷️ *Grup:* ${groupName}
│ 🏫 *Fokus Kelas:* ${currentClass}
╰───────────────────────────

${globalOn ? "Semua pengingat perkuliahan **sudah aktif otomatis (Auto ON)** di setiap grup WhatsApp tanpa perlu diaktifkan manual!" : "Auto-notif grup saat ini **MATI secara global** 🔴. Tidak ada pengingat yang dikirim ke grup mana pun sampai Kak Musa mengaktifkannya lagi dengan *${config.prefix}notif on*."}

╭─「 ⏰ ３  ＷＡＫＴＵ  ＰＥＮＧＩＮＧＡＴ 」
│ 1. 🕒 *H-30 Menit* › _Persiapan awal materi & sarapan_
│ 2. ⏳ *H-15 Menit* › _Persiapan ruangan & device_
│ 3. 🔔 *Saat Dimulai* › _Tepat jam perkuliahan & absensi_
╰───────────────────────────

╭─「 ⚙️ ＰＥＮＧＡＴＵＲＡＮ  ＫＥＬＡＳ 」
│ ⭔ *${config.prefix}notif kelas 2ia13* › _Kunci khusus 2IA13_
│ ⭔ *${config.prefix}notif kelas 2ia14* › _Kunci khusus 2IA14_
│ ⭔ *${config.prefix}notif kelas 2ia15* › _Kunci khusus 2IA15 (owner)_
│ ⭔ *${config.prefix}notif mute* › _Bisukan di grup ini_
│ ⭔ *${config.prefix}notif off* › _Matikan semua auto-notif (owner)_
│ ⭔ *${config.prefix}notif on* › _Nyalakan lagi (owner)_
╰───────────────────────────

${config.footer}
`.trim();

    const infoButtons = [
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
          display_text: "🏫 Kunci 2IA13",
          id: `${config.prefix}notif kelas 2ia13`
        }
      },
      {
        name: "quick_reply",
        buttonParamsJson: {
          display_text: "🏫 Kunci 2IA14",
          id: `${config.prefix}notif kelas 2ia14`
        }
      },
      {
        name: "quick_reply",
        buttonParamsJson: {
          display_text: "🏫 Kunci 2IA15",
          id: `${config.prefix}notif kelas 2ia15`
        }
      },
      {
        name: "quick_reply",
        buttonParamsJson: {
          display_text: (!globalOn || isMuted) ? "🔔 Aktifkan Notif" : "🔕 Bisukan Grup Ini",
          id: (!globalOn || isMuted) ? `${config.prefix}notif on` : `${config.prefix}notif mute`
        }
      }
    ];

    try {
      await sendInteractiveButtons(sock, from, {
        title: "🔔 STATUS AUTO NOTIFIKASI",
        text: infoText,
        buttons: infoButtons,
        quoted: m
      });
    } catch {
      await sock.sendMessage(from, { text: infoText }, { quoted: m });
    }
  }
};
