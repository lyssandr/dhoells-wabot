const config = require("../../config");
const { isOwnerNumber } = require("../utils/ownerGate");
const {
  cleanJid,
  cleanGroupParticipants,
  phoneToJid,
  formatPhoneNumber
} = require("../utils/jidHelper");
const { sendInteractiveButtons } = require("../utils/buttonHelper");

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

module.exports = {
  name: "pushkontak",
  aliases: ["push", "pushcontact", "bcgrup", "broadcastmember"],
  description: "Mengirim pesan massal (broadcast) ke seluruh anggota grup khusus Owner",
  execute: async ({
    sock,
    from,
    m,
    args,
    text,
    isGroup,
    isOwner,
    senderNumber,
    groupMetadata,
    groupName
  }) => {
    // 1. Verifikasi Keamanan Owner — ABSOLUT via ownerGate (hanya nomor Musa).
    // isOwner dari handler sudah dihitung via ownerGate; di sini cukup
    // verifikasi ulang nomor pengirim secara exact.
    const isOwnerEffective = Boolean(isOwner) || isOwnerNumber(senderNumber);

    if (!isOwnerEffective) {
      const rejectText = `
╔════════════════════════════════════╗
   ✧ ✦  Ａ Ｋ Ｓ Ｅ Ｓ  Ｄ Ｉ Ｔ Ｏ Ｌ Ａ Ｋ  ✦ ✧
╚════════════════════════════════════╝

╭─「 ⛔ ＫＨＵＳＵＳ  ＯＷＮＥＲ 」
│ Perintah ini merupakan fitur administratif
│ tingkat tinggi khusus Owner (${config.ownerNumber}).
│ Nomor/ID Anda: ${senderNumber || "Unknown"}
╰───────────────────────────

${config.footer}
`.trim();

      return await sock.sendMessage(from, { text: rejectText }, { quoted: m });
    }

    // 2. Validasi Konteks Grup
    if (!isGroup) {
      const notInGroupText = `
╔════════════════════════════════════╗
   ✧ ✦  ＰＥＲＩＮＧＡＴＡＮ  ✦ ✧
╚════════════════════════════════════╝

╭─「 ⚠️ ＫＨＵＳＵＳ  ＧＲＵＰ 」
│ Fitur Push Kontak wajib dijalankan
│ langsung di dalam grup yang anggotanya
│ ingin kamu kirimkan pesan broadcast!
╰───────────────────────────

💡 *Contoh Penggunaan:*
 ⭔ *${config.prefix}pushkontak Halo kak salam kenal!*
 ⭔ *${config.prefix}pushkontak 4 Halo kak salam kenal!* (Jeda 4 detik)

${config.footer}
`.trim();

      return await sock.sendMessage(from, { text: notInGroupText }, { quoted: m });
    }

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

    // 3. Parsing Argumen Jeda & Pesan
    let delaySeconds = 3; // Default 3 detik per kontak agar aman dari ban
    let messageToSend = text.trim();

    // Dukung flag eksplisit --delay=X atau argumen pertama berupa jeda (misal: "4s" atau angka jika ada minimal 2 argumen terpisah)
    if (args[0] && (/^--delay=(\d+)$/i.test(args[0]) || /^\d+s$/i.test(args[0]))) {
      const match = args[0].match(/(\d+)/);
      if (match) {
        delaySeconds = Math.max(2, parseInt(match[1]));
        messageToSend = args.slice(1).join(" ").trim();
      }
    } else if (args.length >= 2 && !isNaN(args[0]) && Number(args[0]) >= 1 && Number(args[0]) <= 60 && !/^\d+\.\s/.test(text)) {
      delaySeconds = Math.max(2, parseInt(args[0]));
      messageToSend = args.slice(1).join(" ").trim();
    }

    if (!messageToSend) {
      const usageText = `
╔════════════════════════════════════╗
   ✧ ✦  Ｐ Ｕ Ｓ Ｈ  Ｋ Ｏ Ｎ Ｔ Ａ Ｋ  ✦ ✧
   « Format Perintah Salah »
╚════════════════════════════════════╝

╭─「 ⚠️ ＰＥＴＵＮＪＵＫ  ＦＯＲＭＡＴ 」
│ Masukkan teks pesan yang ingin kamu kirimkan
│ ke seluruh anggota grup.
╰───────────────────────────

📌 *Contoh Penggunaan:*
 ⭔ *${config.prefix}pushkontak Halo kak, save nomorku ya!*
 ⭔ *${config.prefix}pushkontak 5 Halo kak, save nomorku ya!*
   _(Dengan interval jeda 5 detik per anggota)_

${config.footer}
`.trim();

      return await sock.sendMessage(from, { text: usageText }, { quoted: m });
    }

    const participants = metadata.participants || [];
    const botRawJid = sock.user?.id ? cleanJid(sock.user.id) : "";

    // Kumpulkan seluruh target anggota dengan pembersihan multi-device dan nomor bot
    const targets = cleanGroupParticipants(participants, botRawJid);

    if (targets.length === 0) {
      return await sock.sendMessage(
        from,
        { text: "⚠️ Tidak ada anggota grup lain yang dapat dikirimi pesan." },
        { quoted: m }
      );
    }

    const startInfoText = `
╔════════════════════════════════════╗
   ✧ ✦  Ｐ Ｕ Ｓ Ｈ  Ｋ Ｏ Ｎ Ｔ Ａ Ｋ  ✦ ✧
   « Direct Broadcast Engine »
╚════════════════════════════════════╝

╭─「 🚀 ＳＴＡＴＵＳ  ＢＲＯＡＤＣＡＳＴ 」
│ 👑 *Otoritas:* Owner (${senderNumber})
│ 🏷️ *Grup Asal:* ${metadata.subject}
│ 👥 *Target Penerima:* ${targets.length} Anggota
│ ⏱️ *Jeda Interval:* ${delaySeconds} Detik/Kontak
╰───────────────────────────

╭─「 📝 ＰＲＡＴＩＮＪＡＵ  ＰＥＳＡＮ 」
│ "${messageToSend}"
╰───────────────────────────

⏳ _Proses pengiriman pesan pribadi ke setiap anggota sedang berjalan di latar belakang... Mohon tunggu hingga selesai!_

${config.footer}
`.trim();

    await sock.sendMessage(from, { text: startInfoText }, { quoted: m });

    let successCount = 0;
    let failedCount = 0;
    const startTime = Date.now();

    for (let i = 0; i < targets.length; i++) {
      const targetJid = targets[i];
      try {
        await sock.sendMessage(targetJid, { text: messageToSend });
        successCount++;
        console.log(`[PUSH KONTAK ${i + 1}/${targets.length}] Berhasil terkirim ke: ${targetJid}`);
      } catch (err) {
        failedCount++;
        console.error(`[PUSH KONTAK GAGAL] Ke ${targetJid}:`, err.message);
      }

      // Jeda waktu antar pesan (sleep)
      if (i < targets.length - 1) {
        await sleep(delaySeconds * 1000);
      }
    }

    // Selalu pastikan kirimkan 1 copy konfirmasi langsung ke nomor pribadi owner
    const ownerPersonalJid = phoneToJid(config.ownerNumber);
    try {
      if (ownerPersonalJid) {
        await sock.sendMessage(ownerPersonalJid, {
          text: `📬 *BUKTI PUSH KONTAK CLARYN*\n\nPesan berikut telah sukses dibroadcast ke ${successCount} anggota di grup *${metadata.subject}*:\n\n"${messageToSend}"`
        });
      }
    } catch (e) {
      // Abaikan jika sudah terkirim di dalam loop target
    }

    const durationSeconds = Math.round((Date.now() - startTime) / 1000);

    const finishReportText = `
╔════════════════════════════════════╗
   ✧ ✦  Ｌ Ａ Ｐ Ｏ Ｒ Ａ Ｎ  ✦ ✧
   « Push Contact Broadcast Report »
╚════════════════════════════════════╝

╭─「 📊 ＲＩＮＣＩＡＮ  ＨＡＳＩＬ 」
│ 🏷️ *Grup Target:* ${metadata.subject}
│ 👥 *Total Target:* ${targets.length} Anggota
│ 🟢 *Berhasil:* ${successCount} Pesan Terkirim
│ 🔴 *Gagal:* ${failedCount} Pesan
│ ⏱️ *Total Durasi:* ${durationSeconds} Detik
╰───────────────────────────

Semua pesan broadcast telah selesai diproses oleh Claryn! Salinan bukti juga sudah dikirim ke chat pribadi kamu. ✨

${config.footer}
`.trim();

    const reportButtons = [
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
          display_text: "⏱️ Jadwal Sekarang",
          id: `${config.prefix}jadwal sekarang`
        }
      }
    ];

    try {
      await sendInteractiveButtons(sock, from, {
        title: "📊 LAPORAN PUSH KONTAK",
        text: finishReportText,
        buttons: reportButtons,
        quoted: m
      });
    } catch {
      await sock.sendMessage(from, { text: finishReportText }, { quoted: m });
    }
  }
};
