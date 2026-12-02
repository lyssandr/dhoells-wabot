const fs = require("fs");
const path = require("path");
const os = require("os");
const config = require("../../config");
const { getFormattedTime, formatUptime } = require("../utils/timeHelper");
const { sendInteractiveButtons } = require("../utils/buttonHelper");
const { formatWhatsAppText } = require("../utils/waFormat");

// Panel status VPS untuk sapaan awal menu (perintah user 2026-11-25:
// ganti sapaan awal jadi indikator VPS). Format dirapikan 2026-11-25:
// tiap baris pendek supaya tidak terpotong di layar HP.
function getVpsStatus(botUptimeSec) {
  const fmtGB = (b) => (b / 1024 / 1024 / 1024).toFixed(1);
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const usedMem = totalMem - freeMem;
  const memPct = Math.round((usedMem / totalMem) * 100);
  const load = os.loadavg()[0].toFixed(2);
  const cpuCount = os.cpus().length;
  let diskLine = null;
  try {
    const st = fs.statfsSync("/");
    const total = st.bsize * st.blocks;
    const free = st.bsize * st.bfree;
    const used = total - free;
    const pct = Math.round((used / total) * 100);
    diskLine = `├ Disk: ${fmtGB(used)}/${fmtGB(total)} GB (${pct}%)`;
  } catch { /* statfs tidak tersedia: lewati baris disk */ }
  const lines = [
    `🖥️ *VPS STATUS*`,
    `├ Host: ${os.hostname()}`,
    `├ Uptime: ${formatUptime(os.uptime())}`,
    `├ RAM: ${fmtGB(usedMem)}/${fmtGB(totalMem)} GB (${memPct}%)`,
    `├ CPU: ${cpuCount} core • Load ${load}`,
  ];
  if (diskLine) lines.push(diskLine);
  lines.push(`└ Bot aktif: ${formatUptime(botUptimeSec)}`);
  return lines.join("\n");
}

module.exports = {
  name: "menu",
  aliases: ["", "help", "start", "allmenu"],
  description: "Menampilkan menu utama bot full tombol interaktif",
  execute: async ({ sock, from, m, startTime, senderName, senderNumber, isGroup, isPrivate, groupName, isOwner }) => {
    const timeInfo = getFormattedTime();
    // startTime datang dari handler; kalau tidak ada (mis. dipanggil
    // tanpa konteks), pakai uptime proses supaya tidak tampil "NaNd".
    const botUptimeSec = startTime ? (Date.now() - startTime) / 1000 : process.uptime();
    const uptime = formatUptime(botUptimeSec);

    const greetingText = getVpsStatus(botUptimeSec);

    // Body tombol dibuat SINGKAT — menu teks raksasa (kartu box) sudah
    // dihapus 2026-11-09 atas perintah user: menu tampil FULL tombol,
    // tanpa "Baca selengkapnya". Info penting (tanggal, jam, uptime)
    // tetap ada di sini, ringkas.
    const buttonsText = `${greetingText}\n\n📅 ${timeInfo.hari}, ${timeInfo.tanggal} • ${timeInfo.jam} WIB\n\nPilih menu cepat di bawah ini kak: ✨`;

    // Isi lengkap menu tetap ada di dropdown single_select (6 seksi, 29 baris).
    const singleSelectSections = [
      {
        title: "📚 Jadwal & Perkuliahan",
        rows: [
          {
            header: "⏱️ Jadwal Sekarang",
            title: "Cek Kuliah Aktif Jam Ini",
            description: "Lihat matkul yang sedang berjalan & berikutnya",
            id: `${config.prefix}jadwal sekarang`
          },
          {
            header: "🔔 Auto Notifikasi",
            title: "Status Pengingat Kuliah",
            description: "Auto-Notif H-30m, H-15m & saat mulai kelas",
            id: `${config.prefix}notif`
          },
          {
            header: "🏫 Jadwal Lengkap Kelas",
            title: "Pilih Kelas (2IA13, 2IA14, 2IA15)",
            description: "Lihat jadwal lengkap mingguan perkuliahan",
            id: `${config.prefix}jadwal`
          },
          {
            header: "🔬 Jadwal Lab Informatika",
            title: "Praktikum Lab J322, J1, & Online",
            description: "Jadwal praktikum lab informatika Gunadarma",
            id: `${config.prefix}jadwal lab`
          },
          {
            header: "💻 Big Data DGX A-100",
            title: "Status Moda Big Data",
            description: "Hands-On DGX A-100 vs Self-Study",
            id: `${config.prefix}jadwal bigdata`
          },
          {
            header: "📚 Jadwal Kursus LEPKOM",
            title: "Kursus LEPKOM Web Programming",
            description: "Jadwal kursus LEPKOM 2IA13, 2IA14, 2IA15",
            id: `${config.prefix}jadwal lepkom`
          },
          {
            header: "📚 RPS Semester 3",
            title: "RPS Semua Matkul (2IA13/14/15)",
            description: "Rencana Pembelajaran Semester resmi Gunadarma",
            id: `${config.prefix}rps`
          }
        ]
      },
      {
        title: "✉️ Temporary Email & Keamanan",
        rows: [
          {
            header: "📬 Status Temp Mail",
            title: "Cek Alamat Email Aktif",
            description: "Cek email sementara aktif sesi kamu",
            id: `${config.prefix}tempmail`
          },
          {
            header: "🔄 Buat Email Baru",
            title: "Email Baru + Password Super Kuat",
            description: "Generate email acak & password CSPRNG",
            id: `${config.prefix}tempmail new`
          },
          {
            header: "📥 Kotak Masuk / OTP",
            title: "Cek Kotak Masuk Surat",
            description: "Ambil kode verifikasi OTP / isi surat",
            id: `${config.prefix}tempmail inbox`
          },
          {
            header: "🔐 Password Generator",
            title: "Password Kuat CSPRNG",
            description: "Generate password acak tingkat militer",
            id: `${config.prefix}password 24`
          }
        ]
      },
      {
        title: "🤖 Claryn AI Assistant",
        rows: [
          {
            header: "👤 Profil Memori AI",
            title: "Cek Memori Personal",
            description: "Lihat data & preferensi yang diingat Claryn",
            id: `${config.prefix}claryn profil`
          },
          {
            header: "🌤️ Cuaca Tambun Selatan",
            title: "Cuaca Real-Time Tambun Selatan",
            description: "Suhu & cuaca Bekasi Tambun Selatan",
            id: `${config.prefix}claryn cuaca tambun selatan bekasi`
          },
          {
            header: "🌤️ Cuaca Kalimalang",
            title: "Cuaca Real-Time Kalimalang",
            description: "Suhu & cuaca Kalimalang Bekasi",
            id: `${config.prefix}claryn cuaca kalimalang bekasi`
          },
          {
            header: "🧠 Auto-Improve Claryn",
            title: "Log Peningkatan AI",
            description: "Cek wawasan pembelajaran sistem Claryn",
            id: `${config.prefix}claryn improve`
          },
          {
            header: "🧹 Reset Percakapan AI",
            title: "Bersihkan Sesi Chat",
            description: "Reset ingatan percakapan sesi ini",
            id: `${config.prefix}claryn reset`
          },
          {
            header: "🎙️ Voice Note Claryn",
            title: "Tanya Dijawab Voice Note",
            description: ".vn <pertanyaan> — jawaban dikirim sebagai VN",
            id: `${config.prefix}vn`
          }
        ]
      },
      {
        title: "🎮 Hiburan & Musik",
        rows: [
          {
            header: "🎮 Game UNO vs AI",
            title: "Main UNO Lawan AI",
            description: "UNO interaktif 3 mode: Klasik, No Mercy, Flip",
            id: `${config.prefix}uno`
          },
          {
            header: "🎵 Pemutar Musik Rich",
            title: "Putar Lagu + Lirik Karaoke",
            description: "Lagu bunyi di kartu + lirik sinkron",
            id: `${config.prefix}play2`
          },
          {
            header: "👑 Reaction VIP Channel",
            title: "Reaction VIP Saluran WA",
            description: "Kirim reaction ke postingan channel WA",
            id: `${config.prefix}rch`
          },
          {
            header: "🏅 Badge Realtime",
            title: "Badge Realtime (Owner)",
            description: "Reaction stiker otomatis di tiap pesan masuk",
            id: `${config.prefix}badge`
          },
          {
            header: "🥛 Tebak Gelas Cari Kunci",
            title: "Cari Kunci di Gelas",
            description: "1 kunci di bawah 1 dari 4 gelas — temukan!",
            id: `${config.prefix}gelas`
          }
        ]
      },
      {
        title: "🎨 Stiker & GIF",
        rows: [
          {
            header: "🖼️ Stiker Otomatis",
            title: "Foto/Video Jadi Stiker",
            description: "Kirim foto/video + caption .stiker, atau balas foto",
            id: `${config.prefix}stiker`
          },
          {
            header: "🎞️ Video ke GIF",
            title: "Video/Stiker Jadi GIF",
            description: "Balas video atau stiker animasi dengan .togif",
            id: `${config.prefix}togif`
          },
          {
            header: "🎬 Stiker Bergerak",
            title: "Video/GIF Jadi Stiker Bergerak",
            description: "Balas video atau GIF dengan .stikergerak",
            id: `${config.prefix}stikergerak`
          },
          {
            header: "🎨 Generate Foto",
            title: "Minta Claryn Buatkan Foto",
            description: ".gambar <deskripsi> — buat foto baru via Gemini ⚡ (~30 detik)",
            id: `${config.prefix}gambar`
          },
          {
            header: "✏️ Edit Foto",
            title: "Edit Foto Balasan",
            description: ".edit <instruksi> — balas foto untuk diedit (~1-2 menit)",
            id: `${config.prefix}edit`
          }
        ]
      },
      {
        title: "🎬 Video Jernih",
        rows: [
          {
            header: "✨ Jernihkan Video",
            title: "Video Jadi Jernih & HD",
            description: "Balas video dengan .jernih — denoise + tajam + 720p",
            id: `${config.prefix}jernih`
          },
          {
            header: "🌊 Haluskan Video",
            title: "Gerakan Jadi Halus 60fps",
            description: "Balas video dengan .smooth — jernih + interpolasi 60fps",
            id: `${config.prefix}smooth`
          }
        ]
      },
      {
        title: "⬇️ Download Video",
        rows: [
          {
            header: "⬇️ Download IG / TikTok / YT",
            title: "Download Video dari Link",
            description: ".dl <link> — Instagram, TikTok, YouTube (maks 45 MB)",
            id: `${config.prefix}dl`
          }
        ]
      },
      {
        title: "🎰 Kasino",
        rows: [
          {
            header: "🎰 Lobi Kasino",
            title: "Lobi Kasino",
            description: "Saldo, daftar game & pemain terkaya",
            id: `${config.prefix}kasino`
          },
          {
            header: "🎰 Slot Machine",
            title: "Main Slot",
            description: "3 reel · hadiah sampai 100×",
            id: `${config.prefix}slot`
          },
          {
            header: "🎡 Roulette",
            title: "Main Roulette",
            description: "Merah/hitam 2× · angka tepat 36×",
            id: `${config.prefix}rolet`
          },
          {
            header: "🎲 Dadu 3D",
            title: "Main Dadu",
            description: "Besar/kecil 2× · angka tepat 6×",
            id: `${config.prefix}dadu`
          },
          {
            header: "🪙 Saldo Koin",
            title: "Cek Saldo Koin",
            description: "Saldo & statistik kasino kamu",
            id: `${config.prefix}koin`
          },
          {
            header: "🎁 Klaim Harian",
            title: "Klaim 1.000 Koin",
            description: "Klaim harian kasino (24 jam)",
            id: `${config.prefix}klaim`
          },
          {
            header: "🏆 Pemain Terkaya",
            title: "Leaderboard Kasino",
            description: "5 pemain dengan koin terbanyak",
            id: `${config.prefix}topkoin`
          }
        ]
      },
      {
        title: "⚙️ Utilitas & Status Sistem",
        rows: [
          {
            header: "🚀 Speed Test & Ping",
            title: "Cek Kecepatan Bot",
            description: "Cek latency respon & performa server",
            id: `${config.prefix}ping`
          },
          {
            header: "👑 Kontak Owner",
            title: "Informasi Pengembang",
            description: "Hubungi kontak resmi owner Claryn",
            id: `${config.prefix}owner`
          },
          {
            header: "🎵 Lagu SPIRITS WAKE UP",
            title: "Putar SPIRITS WAKE UP",
            description: "Kirim lagu SPIRITS WAKE UP — RAMA SPIRITS",
            id: `${config.prefix}lagu`
          }
        ]
      }
    ];

    // Seksi DHOX — hanya owner (perintah user 2026-11-25).
    // Mode gelap: foto Mawen + SPIRITS WAKE UP + Sherlock OSINT.
    if (isOwner) {
      singleSelectSections.push({
        title: "👻 DHOX — Owner Only",
        rows: [
          {
            header: "👻 Mode DHOX",
            title: "Buka Menu DHOX",
            description: "Foto Mawen + SPIRITS WAKE UP + Sherlock OSINT",
            id: `${config.prefix}dhox`
          },
          {
            header: "🔍 Sherlock OSINT",
            title: "Lacak Username 400+ Situs",
            description: "Ketik .sherlock <username> — hasil dikirim otomatis",
            id: `${config.prefix}sherlock`
          }
        ]
      });
    }

    const buttons = [
      {
        name: "single_select",
        buttonParamsJson: {
          // Judul dipendekkan 2026-11-09: "BUKA DAFTAR MENU LENGKAP"
          // terpotong jadi "BUKA DAFTAR MENU LEN..." di HP.
          title: "📋 MENU LENGKAP",
          sections: singleSelectSections
        }
      },
      // Tombol DHOX di bawah MENU LENGKAP — hanya owner (perintah user 2026-11-25).
      ...(isOwner ? [{
        name: "quick_reply",
        buttonParamsJson: {
          display_text: "👻 DHOX Mode",
          id: `${config.prefix}dhox`
        }
      }] : []),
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
          display_text: "✉️ Temp Mail",
          id: `${config.prefix}tempmail`
        }
      },
      {
        name: "cta_url",
        buttonParamsJson: {
          display_text: "🌐 Portal BAAK UG",
          url: "https://baak.gunadarma.ac.id"
        }
      }
    ];

    // 1. SATU-SATUNYA tampilan menu: pesan tombol interaktif, dengan
    // foto Claryn sebagai header gambar (visual tetap ada, tanpa teks
    // menu raksasa di atasnya).
    const imagePath = path.join(__dirname, "../../assets/claryn.jpg");
    let sentButtonsMsg = null;
    try {
      sentButtonsMsg = await sendInteractiveButtons(sock, from, {
        title: "QUICK BUTTONS",
        text: buttonsText,
        footer: `${config.footer}`,
        buttons,
        image: fs.existsSync(imagePath) ? imagePath : null,
        quoted: m
      });
    } catch (errButtons) {
      console.warn("Tombol interaktif gagal, kirim menu teks ringkas sebagai fallback:", errButtons.message);
      // Fallback DARURAT saja (bukan menu utama): teks ringkas, tanpa
      // kartu box raksasa — supaya user tetap bisa pakai bot bila klien
      // WA-nya tidak mendukung tombol interaktif.
      const fallbackText = formatWhatsAppText(`
*MENU*
${greetingText}
📅 ${timeInfo.hari}, ${timeInfo.tanggal} • ${timeInfo.jam} WIB
⏳ Aktif: ${uptime}

Perintah utama:
• ${config.prefix}jadwal sekarang — kuliah aktif jam ini
• ${config.prefix}notif — status auto-notif kuliah
• ${config.prefix}jadwal — jadwal lengkap kelas
• ${config.prefix}rps — RPS semester 3 (AP3, Inforkes, Legal, OSK, Strukdat, Sains Data, Matin 3, Matlan 1, Statistika 1, Big Data)
• ${config.prefix}tempmail — email sementara
• ${config.prefix}claryn <tanya> — tanya Claryn AI
• ${config.prefix}uno — main UNO lawan AI
• ${config.prefix}gelas — tebak gelas, cari 1 kunci
• ${config.prefix}stiker — foto/video jadi stiker WA
• ${config.prefix}togif — video/stiker animasi jadi GIF
• ${config.prefix}jernih — jernihkan video jadi HD 720p
• ${config.prefix}smooth — jernih + gerakan halus 60fps
• ${config.prefix}gambar <deskripsi> — buat foto via Gemini ⚡ (balas foto = edit)
• ${config.prefix}edit <instruksi> — balas foto untuk diedit (~1-2 menit)
• ${config.prefix}vn <pertanyaan> — tanya Claryn, dijawab pakai voice note (~30 detik)
• ${config.prefix}kasino — lobi kasino (slot, roulette, dadu)
• ${config.prefix}play2 <judul lagu> — putar lagu + lirik karaoke
• ${config.prefix}rch <link channel> <emoji> — reaction VIP channel WA
• ${config.prefix}ping — cek kecepatan bot
• ${config.prefix}owner — kontak owner

Ketik ${config.prefix}menu kapan pun butuh bantuan! ✨
      `.trim());
      try {
        sentButtonsMsg = await sock.sendMessage(from, { text: fallbackText }, { quoted: m });
      } catch (e) {
        sentButtonsMsg = await sock.sendMessage(from, { text: fallbackText });
      }
    }

    // 2. Kirim audio tema Claryn dengan fallback
    const opusPath = path.join(__dirname, "../../assets/yapping.opus");
    const mp3Path = path.join(__dirname, "../../assets/yapping.mp3");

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
            { quoted: sentButtonsMsg || m }
          );
        } catch (eAudio) {
          await sock.sendMessage(from, { audio: audioBuffer, mimetype, ptt: true });
        }
      }
    } catch (audioErr) {
      console.error("Gagal mengirim audio tema Claryn:", audioErr.message);
    }
  }
};
