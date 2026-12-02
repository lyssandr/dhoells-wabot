const config = require("../../config");
const { cleanJid } = require("../utils/jidHelper");
const { getFormattedTime, getWIBTime } = require("../utils/timeHelper");
const moment = require("moment-timezone");
const { sendInteractiveButtons } = require("../utils/buttonHelper");

module.exports = {
  name: "group",
  aliases: ["grup", "tagall", "hidetag", "ht", "everyone", "infogrup", "groupinfo", "infogroup"],
  description: "Manajemen dan interaksi grup dengan tampilan Rich UI mewah",
  execute: async ({
    sock,
    from,
    m,
    args,
    text,
    isGroup,
    sender,
    senderName,
    groupMetadata,
    groupName,
    isAdmin,
    isBotAdmin,
    isOwner
  }) => {
    const timeInfo = getFormattedTime();

    // 1. Validasi khusus grup chat
    if (!isGroup) {
      const notInGroupText = `
╔════════════════════════════════════╗
   ✧ ✦  Ｐ Ｅ Ｒ Ｉ Ｎ Ｇ Ａ Ｔ Ａ Ｎ  ✦ ✧
╚════════════════════════════════════╝

╭─「 ⚠️ ＫＨＵＳＵＳ  ＧＲＵＰ 」
│ Perintah ini dirancang khusus untuk
│ interaksi di dalam Grup WhatsApp,
│ bukan di obrolan pribadi (PC).
╰───────────────────────────

💡 _Gunakan perintah ini langsung di dalam grup kelas kamu ya!_

${config.footer}
`.trim();

      return await sock.sendMessage(from, { text: notInGroupText }, { quoted: m });
    }

    const commandUsed = (m.commandUsed || (args[0] ? args[0].toLowerCase() : "")).toLowerCase();

    // 2. Mode Hidetag / Hidden Tag (Broadcast tanpa deretan teks nomor panjang)
    const isHideTag =
      commandUsed === "hidetag" ||
      commandUsed === "ht" ||
      args[0]?.toLowerCase() === "hidetag" ||
      args[0]?.toLowerCase() === "ht";

    // 3. Mode TagAll (Mention seluruh anggota dengan daftar nama rapi & mewah)
    const isTagAll =
      commandUsed === "tagall" ||
      commandUsed === "everyone" ||
      args[0]?.toLowerCase() === "tagall" ||
      args[0]?.toLowerCase() === "everyone";

    // Pastikan metadata grup tersedia
    let metadata = groupMetadata;
    if (!metadata || !metadata.participants) {
      try {
        metadata = await sock.groupMetadata(from);
      } catch (err) {
        return await sock.sendMessage(
          from,
          { text: `⚠️ *Gagal membaca data anggota grup:* ${err.message}` },
          { quoted: m }
        );
      }
    }

    const participants = metadata.participants || [];
    const cleanSenderJid = cleanJid(sender);
    const mentions = participants.map(p => cleanJid(p.id)).filter(Boolean);

    // Verifikasi Otorisasi: Hidetag & Tagall hanya diizinkan untuk Admin Grup atau Owner Bot
    if (isHideTag || isTagAll) {
      if (!isAdmin && !isOwner) {
        const rejectBroadcastText = `
╔════════════════════════════════════╗
   ✧ ✦  Ａ Ｋ Ｓ Ｅ Ｓ  Ｄ Ｉ Ｔ Ｏ Ｌ Ａ Ｋ  ✦ ✧
╚════════════════════════════════════╝

╭─「 ⛔ ＫＨＵＳＵＳ  ＡＤＭＩＮ  ＧＲＵＰ 」
│ Fitur *${isHideTag ? "Hidetag" : "TagAll"}* hanya dapat digunakan
│ oleh *Admin Grup* atau *Owner Bot* demi mencegah
│ penyalahgunaan spam mention kepada seluruh anggota.
╰───────────────────────────

💡 _Jika ada pengumuman penting, silakan hubungi admin grup ya!_

${config.footer}
`.trim();
        return await sock.sendMessage(from, { text: rejectBroadcastText }, { quoted: m });
      }
    }

    // =========================================================================
    // FITUR A: HIDETAG (Mention Tersembunyi Tanpa List Nomor)
    // =========================================================================
    if (isHideTag) {
      let pesanPengumuman = text
        .replace(/^(hidetag|ht)\s*/i, "")
        .trim();

      if (!pesanPengumuman) {
        pesanPengumuman = "Perhatian kepada seluruh anggota grup!";
      }

      const hideTagText = `
╔════════════════════════════════════╗
   ✧ ✦  Ｂ Ｒ Ｏ Ａ Ｄ Ｃ Ａ Ｓ Ｔ  ✦ ✧
   « Hidden Mention Seluruh Anggota »
╚════════════════════════════════════╝

╭─「 📢 ＩＮＦＯ  ＰＥＮＧＵＭＵＭＡＮ 」
│ 🏷️ *Grup:* ${metadata.subject}
│ 👤 *Pengirim:* @${cleanSenderJid.split("@")[0]}
│ 🗓️ *Hari/Tgl:* ${timeInfo.hari}, ${timeInfo.tanggal}
│ ⏰ *Waktu:* ${timeInfo.jam} WIB
│ 👥 *Penerima:* ${participants.length} Anggota
╰───────────────────────────

╭─「 📝 ＰＥＳＡＮ 」
│ ${pesanPengumuman}
╰───────────────────────────

💡 _Pesan ini otomatis menotifikasi seluruh anggota grup._

${config.footer}
`.trim();

      return await sock.sendMessage(
        from,
        {
          text: hideTagText,
          mentions: mentions
        },
        { quoted: m }
      );
    }

    // =========================================================================
    // FITUR B: TAGALL (Daftar Anggota Lengkap dengan Rich Grid Box)
    // =========================================================================
    if (isTagAll) {
      let pesanPengumuman = text
        .replace(/^(tagall|everyone)\s*/i, "")
        .trim();

      if (!pesanPengumuman) {
        pesanPengumuman = "Perhatian dan mari berkumpul semua anggota!";
      }

      const memberListFormatted = participants.map((p, idx) => {
        const cleanMemberJid = cleanJid(p.id);
        const num = cleanMemberJid.split("@")[0];
        const numFormatted = String(idx + 1).padStart(2, "0");
        const roleBadge = p.admin
          ? (p.admin === "superadmin" ? " 👑 [Owner]" : " 🛡️ [Admin]")
          : "";
        return `│ [${numFormatted}] @${num}${roleBadge}`;
      }).join("\n");

      const tagAllText = `
╔════════════════════════════════════╗
   ✧ ✦  Ｔ Ａ Ｇ  Ａ Ｌ Ｌ  ✦ ✧
   « Roster Mention Semua Anggota »
╚════════════════════════════════════╝

╭─「 📢 ＩＮＦＯ  ＰＥＮＧＵＭＵＭＡＮ 」
│ 🏷️ *Grup:* ${metadata.subject}
│ 👤 *Pengirim:* @${cleanSenderJid.split("@")[0]}
│ 🗓️ *Hari/Tgl:* ${timeInfo.hari}, ${timeInfo.tanggal}
│ ⏰ *Waktu:* ${timeInfo.jam} WIB
│ 👥 *Total:* ${participants.length} Anggota
╰───────────────────────────

╭─「 💬 ＩＳＩ  ＰＥＳＡＮ 」
│ "${pesanPengumuman}"
╰───────────────────────────

╭─「 👥 ＤＡＦＴＡＲ  ＡＮＧＧＯＴＡ 」
${memberListFormatted}
╰───────────────────────────

${config.footer}
`.trim();

      return await sock.sendMessage(
        from,
        {
          text: tagAllText,
          mentions: mentions
        },
        { quoted: m }
      );
    }

    // =========================================================================
    // FITUR C: INFOGRUP (Dashboard Informasi & Statistik Grup)
    // =========================================================================
    const members = metadata.participants || [];
    const admins = members.filter(p => p.admin === "admin" || p.admin === "superadmin");
    const adminMentions = admins.map(a => cleanJid(a.id)).filter(Boolean);

    let descRaw = metadata.desc ? metadata.desc.toString().trim() : "";
    let descLines = descRaw
      ? descRaw.split("\n").map(l => `│ ${l}`).join("\n")
      : "│ _Tidak ada deskripsi grup yang disetel._";

    // Format tanggal pembuatan grup jika ada
    let creationStr = "Tidak tercatat";
    if (metadata.creation) {
      try {
        creationStr = moment(metadata.creation * 1000)
          .tz(config.timezone)
          .locale("id")
          .format("DD MMMM YYYY, HH:mm [WIB]");
      } catch (e) {
        creationStr = "Tidak tercatat";
      }
    }

    // Pembuat grup
    let creatorNum = metadata.owner ? cleanJid(metadata.owner).split("@")[0] : "Admin Sistem";

    const adminListFormatted = admins.map((a, i) => {
      const aNum = cleanJid(a.id).split("@")[0];
      const idxStr = String(i + 1).padStart(2, "0");
      const tag = a.admin === "superadmin" ? "Founder / Superadmin 👑" : "Admin Grup 🛡️";
      return `│ [${idxStr}] @${aNum} › _${tag}_`;
    }).join("\n");

    const groupDashboardText = `
╔════════════════════════════════════╗
   ✧ ✦  Ｉ Ｎ Ｆ Ｏ  Ｇ Ｒ Ｕ Ｐ  ✦ ✧
   « WhatsApp Group Dashboard »
╚════════════════════════════════════╝

╭─「 🏛️ ＲＩＮＣＩＡＮ  ＧＲＵＰ 」
│ 🏷️ *Nama Grup:* ${metadata.subject}
│ 🆔 *ID Grup:* ${metadata.id}
│ 📅 *Dibuat:* ${creationStr}
│ 👑 *Pembuat:* @${creatorNum}
│ 👥 *Total Anggota:* ${members.length} Orang
│ 🛡️ *Jumlah Admin:* ${admins.length} Orang
│ 🤖 *Status Claryn:* ${isBotAdmin ? "Admin Grup 🛡️" : "Anggota Biasa"}
╰───────────────────────────

╭─「 📝 ＤＥＳＫＲＩＰＳＩ  ＧＲＵＰ 」
${descLines}
╰───────────────────────────

╭─「 👑 ＤＡＦＴＡＲ  ＡＤＭＩＮ 」
${adminListFormatted}
╰───────────────────────────

╭─「 ⚡ ＭＥＮＵ  ＰＩＮＴＡＳＡＮ 」
│ ⭔ *${config.prefix}tagall <pesan>* › _Mention anggota dengan list_
│ ⭔ *${config.prefix}hidetag <pesan>* › _Broadcast tag tersembunyi_
│ ⭔ *${config.prefix}jadwal sekarang* › _Kuliah aktif jam ini_
│ ⭔ *${config.prefix}link* › _Portal akademik & grup materi_
╰───────────────────────────

${config.footer}
`.trim();

    const allMentions = [...adminMentions];
    if (metadata.owner) allMentions.push(cleanJid(metadata.owner));

    const groupButtons = [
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
          display_text: "🌐 Link Portal UG",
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
      await sendInteractiveButtons(sock, from, {
        title: "🏛️ DASHBOARD GRUP WHATSAPP",
        text: groupDashboardText,
        buttons: groupButtons,
        quoted: m
      });
    } catch {
      await sock.sendMessage(
        from,
        {
          text: groupDashboardText,
          mentions: allMentions
        },
        { quoted: m }
      );
    }
  }
};
