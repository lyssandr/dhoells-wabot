const linksData = require("../database/linksData.json");
const config = require("../../config");
const { sendInteractiveButtons } = require("../utils/buttonHelper");

module.exports = {
  name: "link",
  aliases: ["links", "web", "uglink", "grupwa", "linkgrup"],
  description: "Menampilkan kumpulan link penting website Gunadarma dan grup WhatsApp",
  execute: async ({ sock, from, m, args }) => {
    const query = args[0] ? args[0].toLowerCase() : null;

    // Jika user mencari link grup secara spesifik
    if (query === "grup" || query === "group" || query === "wa") {
      const grupText = `
╔════════════════════════════════════╗
   ✧ ✦  Ｇ Ｒ Ｕ Ｐ  Ｗ Ｈ Ａ Ｔ Ｓ Ａ Ｐ Ｐ  ✦ ✧
   « Tautan Undangan Resmi UG »
╚════════════════════════════════════╝

╭─「 👥 ＩＮＦＯ  ＧＲＵＰ 」
│ 🏷️ *Nama:* ${linksData.grup.name}
│ ℹ️ ${linksData.grup.desc}
╰───────────────────────────

🔗 *Tautan Undangan:*
${linksData.grup.url}

Silakan bergabung untuk update informasi materi dan perkuliahan terbaru! ✨
${config.footer}
`.trim();

      const grupButtons = [
        {
          name: "cta_url",
          buttonParamsJson: {
            display_text: "👥 Buka / Masuk Grup WA",
            url: linksData.grup.url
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
          title: "👥 GRUP WHATSAPP UG",
          text: grupText,
          buttons: grupButtons,
          quoted: m
        });
      } catch {
        return await sock.sendMessage(from, { text: grupText }, { quoted: m });
      }
    }

    // Jika user mencari link website tertentu (filter)
    if (query) {
      const matched = linksData.websites.find(w =>
        w.name.toLowerCase().includes(query) ||
        (w.alias && w.alias.includes(query))
      );

      if (matched) {
        const singleText = `
╔════════════════════════════════════╗
   ✧ ✦  Ｐ Ｏ Ｒ Ｔ Ａ Ｌ  Ｕ Ｇ  ✦ ✧
   « Akses Link Spesifik »
╚════════════════════════════════════╝

╭─「 🌐 *${matched.name.toUpperCase()}* 」
│ ℹ️ ${matched.desc}
│ 🔗 *Tautan:* ${matched.url}
╰───────────────────────────

${config.footer}
`.trim();

        const webButtons = [
          {
            name: "cta_url",
            buttonParamsJson: {
              display_text: `🌐 Buka ${matched.name}`,
              url: matched.url
            }
          },
          {
            name: "quick_reply",
            buttonParamsJson: {
              display_text: "🌐 Semua Link UG",
              id: `${config.prefix}link`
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
            title: `🌐 PORTAL ${matched.name.toUpperCase()}`,
            text: singleText,
            buttons: webButtons,
            quoted: m
          });
        } catch {
          return await sock.sendMessage(from, { text: singleText }, { quoted: m });
        }
      }
    }

    // Tampilkan seluruh daftar link secara lengkap & terstruktur
    let fullText = `
╔════════════════════════════════════╗
   ✧ ✦  Ｐ Ｏ Ｒ Ｔ Ａ Ｌ  Ｈ Ｕ Ｂ  ✦ ✧
   « Kumpulan Link Resmi Gunadarma »
╚════════════════════════════════════╝

╭─「 👥 ＧＲＵＰ  ＷＨＡＴＳＡＰＰ 」
│ ⭔ *Link Grup Materi:*
│   ${linksData.grup.url}
╰───────────────────────────

╭─「 🏛️ ＡＫＡＤＥＭＩＫ & ＫＡＭＰＵＳ 」
│ ⭔ *Web Utama Gunadarma:*
│   ${linksData.websites[0].url}
│ ⭔ *BAAK (Akademik & Jadwal):*
│   ${linksData.websites[1].url}
│ ⭔ *Studentsite (Loket Online & Nilai):*
│   ${linksData.websites[2].url}
│ ⭔ *V-Class (Perkuliahan Daring):*
│   ${linksData.websites[3].url}
│ ⭔ *PSMA Online (Sertifikat & Dokumen):*
│   ${linksData.websites[4].url}
│ ⭔ *Perpustakaan (E-Library UG):*
│   ${linksData.websites[5].url}
│ ⭔ *UAS Online:*
│   ${linksData.websites[6].url}
│ ⭔ *Ujian Mandiri (UM / SP):*
│   ${linksData.websites[7].url}
│ ⭔ *Kemahasiswaan & Beasiswa:*
│   ${linksData.websites[8].url}
│ ⭔ *Sistem DGX A-100 (Big Data):*
│   ${linksData.websites[9].url}
╰───────────────────────────

💡 *Tips:* Ketik *${config.prefix}link <nama>* untuk akses cepat (contoh: *${config.prefix}link vclass*, *${config.prefix}link grup*).

${config.footer}
`.trim();

    const fullButtons = [
      {
        name: "cta_url",
        buttonParamsJson: {
          display_text: "🏛️ Portal BAAK UG",
          url: "https://baak.gunadarma.ac.id"
        }
      },
      {
        name: "cta_url",
        buttonParamsJson: {
          display_text: "📖 V-Class Gunadarma",
          url: "https://v-class.gunadarma.ac.id"
        }
      },
      {
        name: "cta_url",
        buttonParamsJson: {
          display_text: "👥 Grup WhatsApp",
          url: linksData.grup.url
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
        title: "🌐 KUMPULAN LINK PORTAL UG",
        text: fullText,
        buttons: fullButtons,
        quoted: m
      });
    } catch {
      await sock.sendMessage(from, { text: fullText }, { quoted: m });
    }
  }
};
