const fs = require("fs");
const path = require("path");
const config = require("../../config");
const { sendInteractiveButtons } = require("../utils/buttonHelper");

// Mode DHOX — menu khusus owner (perintah user 2026-11-25).
// Foto + lagu MONTAGEM MAWEN (n0m1ko, EYSHI),
// terpisah dari menu Claryn utama (.menu).
// 2026-12-01: lagu DHOX diganti dari SPIRITS WAKE UP ke MONTAGEM MAWEN;
// SPIRITS WAKE UP tetap hidup lewat command .lagu (file spirits-wakeup.*).
module.exports = {
  name: "dhox",
  aliases: ["dhoxmode", "darkmode"],
  description: "Menu khusus owner DHOX (MONTAGEM MAWEN + Sherlock OSINT)",
  execute: async ({ sock, from, m, isOwner }) => {
    if (!isOwner) {
      return await sock.sendMessage(
        from,
        { text: "⚠️ *Mode DHOX khusus owner ya, kak.*" },
        { quoted: m }
      );
    }

    const dhoxText = `
👻 *DHOX MODE* — Owner Only

🎵 *MONTAGEM MAWEN* — n0m1ko, EYSHI

Fitur owner: Sherlock · NETRA · Stiker Suara · Auto-Stiker · Badge · Peek · Push Kontak · Palee

Pilih di bawah ini, Mas. 👻
${config.footer}
`.trim();

    // Semua fitur owner-only (audit total 2026-11-25, 8 command):
    // sherlock, stikersuara, autostiker, badge, peek, pushkontak,
    // palee, dhox. Ping + Lagu ikut sebagai utilitas owner.
    const sections = [
      {
        title: "🔍 OSINT & Intel",
        rows: [
          {
            header: "🔍 Sherlock Username",
            title: "Lacak Username 400+ Situs",
            description: "Ketik .sherlock <username> — hasil dikirim otomatis",
            id: `${config.prefix}sherlock`
          },
          {
            header: "🔍 NETRA OSINT",
            title: "OSINT Nomor, Username, Email, IP",
            description: "Ketik .netra nomor <nomor> / .netra ip <ip> / .netra email <email>",
            id: `${config.prefix}netra`
          }
        ]
      },
      {
        title: "🎨 Stiker & Media",
        rows: [
          {
            header: "🔊 Stiker Bersuara",
            title: "Stiker Suara (Owner Only)",
            description: "Gambar/video + audio, maks 10 dtk statis / 5 dtk animasi",
            id: `${config.prefix}stikersuara`
          },
          {
            header: "🎨 Auto-Stiker",
            title: "Auto Ubah Foto/Video Jadi Stiker",
            description: "Aktif/matikan auto-stiker di chat ini",
            id: `${config.prefix}autostiker`
          },
          {
            header: "🏷️ Badge Stiker",
            title: "Badge Stiker & Realtime",
            description: "Ganti badge stiker + reaction otomatis tiap pesan",
            id: `${config.prefix}badge`
          },
          {
            header: "👁️ Peek Sekali-Lihat",
            title: "Reveal Foto/Video Sekali-Lihat",
            description: "Balas pesan sekali-lihat untuk jadi permanen",
            id: `${config.prefix}peek`
          }
        ]
      },
      {
        title: "📣 Owner Tools",
        rows: [
          {
            header: "📣 Push Kontak",
            title: "Broadcast ke Anggota Grup",
            description: "Kirim pesan massal ke seluruh anggota grup",
            id: `${config.prefix}pushkontak`
          },
          {
            header: "💬 Palee AI",
            title: "Tanya Langsung ke Palee",
            description: "Dijawab dari memori botwa + memori Palee",
            id: `${config.prefix}palee`
          }
        ]
      },
      {
        title: "🖥️ Sistem",
        rows: [
          {
            header: "🚀 Speed Test & Ping",
            title: "Cek Kecepatan Bot",
            description: "Cek latency respon & performa server",
            id: `${config.prefix}ping`
          },
          {
            header: "🎵 Lagu MONTAGEM MAWEN",
            title: "Putar MONTAGEM MAWEN",
            description: "Kirim ulang lagu MONTAGEM MAWEN — n0m1ko, EYSHI",
            id: `${config.prefix}dhox`
          }
        ]
      }
    ];

    const buttons = [
      {
        name: "single_select",
        buttonParamsJson: {
          title: "👻 MENU DHOX",
          sections
        }
      },
      {
        name: "quick_reply",
        buttonParamsJson: {
          display_text: "Menu Utama",
          id: `${config.prefix}menu`
        }
      },
      {
        name: "quick_reply",
        buttonParamsJson: {
          display_text: "Ping",
          id: `${config.prefix}ping`
        }
      }
    ];

    const imagePath = path.join(__dirname, "../../assets/dhox.jpg");
    let sentMsg = null;
    try {
      sentMsg = await sendInteractiveButtons(sock, from, {
        title: "👻 DHOX MODE",
        text: dhoxText,
        footer: `${config.footer}`,
        buttons,
        image: fs.existsSync(imagePath) ? imagePath : null,
        quoted: m
      });
    } catch (errButtons) {
      console.warn("Tombol DHOX gagal, kirim teks sebagai fallback:", errButtons.message);
      try {
        sentMsg = await sock.sendMessage(from, { text: dhoxText }, { quoted: m });
      } catch (e) {
        sentMsg = await sock.sendMessage(from, { text: dhoxText });
      }
    }

    // Kirim lagu MONTAGEM MAWEN sebagai voice note
    const opusPath = path.join(__dirname, "../../assets/montagem-mawen.opus");
    const mp3Path = path.join(__dirname, "../../assets/montagem-mawen.mp3");
    try {
      const audioBuffer = fs.existsSync(opusPath)
        ? fs.readFileSync(opusPath)
        : (fs.existsSync(mp3Path) ? fs.readFileSync(mp3Path) : null);
      if (audioBuffer) {
        const mimetype = fs.existsSync(opusPath) ? "audio/ogg; codecs=opus" : "audio/mp4";
        try {
          await sock.sendMessage(
            from,
            { audio: audioBuffer, mimetype, ptt: true },
            { quoted: sentMsg || m }
          );
        } catch (eAudio) {
          await sock.sendMessage(from, { audio: audioBuffer, mimetype, ptt: true });
        }
      }
    } catch (audioErr) {
      console.error("Gagal mengirim audio DHOX:", audioErr.message);
    }
  }
};
