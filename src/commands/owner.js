const config = require("../../config");
const { sendInteractiveButtons } = require("../utils/buttonHelper");

module.exports = {
  name: "owner",
  aliases: ["creator", "developer", "pemilik"],
  description: "Menampilkan kontak resmi pemilik bot Claryn",
  execute: async ({ sock, from, m }) => {
    const vcard =
      "BEGIN:VCARD\n" +
      "VERSION:3.0\n" +
      `FN:${config.ownerName}\n` +
      `ORG:Claryn AI Team;\n` +
      `TEL;type=CELL;type=VOICE;waid=${config.ownerNumber}:+${config.ownerNumber}\n` +
      "END:VCARD";

    const ownerText = `
╔════════════════════════════════════╗
   ✧ ✦  Ｏ Ｗ Ｎ Ｅ Ｒ  Ｉ Ｎ Ｆ Ｏ  ✦ ✧
   « Official Creator & Developer »
╚════════════════════════════════════╝

╭─「 👑 ＫＯＮＴＡＫ  ＲＥＳＭＩ 」
│ ⭔ 👤 *Nama:* ${config.ownerName}
│ ⭔ 📱 *Nomor:* +${config.ownerNumber} (085975216127)
│ ⭔ 🆔 *Owner LID:* ${config.ownerLid || "143362233520260"}
│ ⭔ 🤖 *Role:* Sovereign Creator of Claryn
╰───────────────────────────

Silakan hubungi kontak resmi di atas untuk keperluan administrasi, perizinan, atau penambahan fitur bot. ✨

${config.footer}
`.trim();

    await sock.sendMessage(
      from,
      {
        contacts: {
          displayName: config.ownerName,
          contacts: [{ vcard }]
        }
      },
      { quoted: m }
    );

    const ownerButtons = [
      {
        name: "cta_url",
        buttonParamsJson: {
          display_text: "💬 Chat WA Owner",
          url: `https://wa.me/${config.ownerNumber}`
        }
      },
      {
        name: "quick_reply",
        buttonParamsJson: {
          display_text: "⏱️ Jadwal Kuliah",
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
      await sendInteractiveButtons(sock, from, {
        title: "👑 KONTAK RESMI OWNER",
        text: ownerText,
        buttons: ownerButtons,
        quoted: m
      });
    } catch {
      await sock.sendMessage(from, { text: ownerText }, { quoted: m });
    }
  }
};
