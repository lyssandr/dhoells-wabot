const fs = require("fs");
const path = require("path");
const config = require("../../config");
const { sendInteractiveButtons } = require("../utils/buttonHelper");

module.exports = {
  name: "lagu",
  aliases: ["music", "play", "yapping", "song"],
  description: "Memutar lagu SPIRITS WAKE UP (RAMA SPIRITS)",
  execute: async ({ sock, from, m }) => {
    const opusPath = path.join(__dirname, "../../assets/spirits-wakeup.opus");
    const mp3Path = path.join(__dirname, "../../assets/spirits-wakeup.mp3");

    const musicCard = `
╔════════════════════════════════════╗
   ✧ ✦  Ｍ Ｕ Ｓ Ｉ Ｃ  Ｐ Ｌ Ａ Ｙ Ｅ Ｒ  ✦ ✧
   « SPIRITS WAKE UP »
╚════════════════════════════════════╝

╭─「 🎵 ＮＯＷ  ＰＬＡＹＩＮＧ 」
│ 🏷️ *Judul:* SPIRITS WAKE UP
│ 🎧 *Format:* High Definition Audio
│ 👻 *Artis:* RAMA SPIRITS
╰───────────────────────────

Selamat menikmati lagunya kak! ✨
${config.footer}
`.trim();

    const musicButtons = [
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
          display_text: "⏱️ Jadwal Kuliah",
          id: `${config.prefix}jadwal`
        }
      },
      {
        name: "quick_reply",
        buttonParamsJson: {
          display_text: "✉️ Temp Mail",
          id: `${config.prefix}tempmail`
        }
      }
    ];

    try {
      try {
        await sendInteractiveButtons(sock, from, {
          title: "🎵 SPIRITS WAKE UP",
          text: musicCard,
          buttons: musicButtons,
          quoted: m
        });
      } catch {
        await sock.sendMessage(from, { text: musicCard }, { quoted: m });
      }

      if (fs.existsSync(opusPath)) {
        const audioBuffer = fs.readFileSync(opusPath);
        return await sock.sendMessage(
          from,
          {
            audio: audioBuffer,
            mimetype: "audio/ogg; codecs=opus",
            ptt: true
          }
        );
      } else if (fs.existsSync(mp3Path)) {
        const audioBuffer = fs.readFileSync(mp3Path);
        return await sock.sendMessage(
          from,
          {
            audio: audioBuffer,
            mimetype: "audio/mp4",
            ptt: true
          }
        );
      } else {
        await sock.sendMessage(
          from,
          { text: "⚠️ File audio `spirits-wakeup.mp3` tidak ditemukan di folder assets." },
          { quoted: m }
        );
      }
    } catch (err) {
      console.error("Gagal memutar lagu:", err);
      await sock.sendMessage(
        from,
        { text: `⚠️ Gagal memutar lagu: ${err.message}` },
        { quoted: m }
      );
    }
  }
};
