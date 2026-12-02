const os = require("os");
const config = require("../../config");
const { formatUptime, getFormattedTime } = require("../utils/timeHelper");
const { sendInteractiveButtons } = require("../utils/buttonHelper");

module.exports = {
  name: "ping",
  aliases: ["speed", "status", "botstatus"],
  description: "Mengecek kecepatan respon dan status performa server bot",
  execute: async ({ sock, from, m, startTime }) => {
    const start = Date.now();
    const memoryUsage = process.memoryUsage();
    const freeMem = Math.round(os.freemem() / 1024 / 1024);
    const totalMem = Math.round(os.totalmem() / 1024 / 1024);
    const usedSystemMem = totalMem - freeMem;
    const usedPercent = Math.round((usedSystemMem / totalMem) * 100);
    const usedRss = Math.round(memoryUsage.rss / 1024 / 1024);
    let latency = 0;
    if (m && m.messageTimestamp) {
      const msgTimeMs = (typeof m.messageTimestamp === "number" ? m.messageTimestamp : Number(m.messageTimestamp)) * 1000;
      latency = Math.max(0, Date.now() - msgTimeMs);
    }
    if (latency <= 0) latency = Math.max(1, Date.now() - start);
    // startTime datang dari handler; kalau tidak ada, pakai uptime
    // proses supaya tidak tampil "NaNd".
    const uptime = formatUptime(startTime ? (Date.now() - startTime) / 1000 : process.uptime());
    const timeInfo = getFormattedTime();

    const pingText = `
╔════════════════════════════════════╗
   ✧ ✦  Ｓ Ｅ Ｒ Ｖ Ｅ Ｒ  Ｓ Ｔ Ａ Ｔ Ｓ  ✦ ✧
   « Claryn High Performance Engine »
╚════════════════════════════════════╝

╭─「 ⚡ ＰＥＲＦＯＲＭＡＮＣＥ 」
│ ⭔ 📶 *Kecepatan Respon:* ~${latency} ms
│ ⭔ ⏱️ *Aktif Sejak:* ${uptime}
│ ⭔ 🕒 *Waktu Server:* ${timeInfo.jam} WIB
│ ⭔ 🟢 *Status:* Prima & Siap Melayani
╰───────────────────────────

╭─「 💻 ＳＰＥＳＩＦＩＫＡＳＩ  ＳＩＳＴＥＭ 」
│ ⭔ 💾 *RAM Bot (RSS):* ${usedRss} MB
│ ⭔ 🖥️ *RAM Server:* ${usedSystemMem} MB / ${totalMem} MB (${usedPercent}%)
│ ⭔ ⚙️ *Platform OS:* ${os.type()} (${os.arch()})
│ ⭔ 🧠 *Node.js:* ${process.version}
╰───────────────────────────

${config.footer}
`.trim();

    const pingButtons = [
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
      },
      {
        name: "quick_reply",
        buttonParamsJson: {
          display_text: "👑 Kontak Owner",
          id: `${config.prefix}owner`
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
        title: "⚡ STATUS & PERFORMA SERVER",
        text: pingText,
        buttons: pingButtons,
        quoted: m
      });
    } catch {
      await sock.sendMessage(from, { text: pingText }, { quoted: m });
    }
  }
};
