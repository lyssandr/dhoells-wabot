const config = require("../../config");
const { phoneToJid } = require("../utils/jidHelper");
const {
  getUserTempmail,
  saveUserTempmail,
  updateUserTempmailPassword,
  updateCachedMessages,
  getCachedMessage,
  deleteUserTempmail
} = require("../database/tempmailManager");
const {
  createTempmail,
  getInboxMessages,
  getMessageDetail,
  cleanEmailHtml,
  formatTimeWIB,
  formatRemainingTime
} = require("../services/tempmailService");
const { generateSuperStrongPassword } = require("../utils/passwordHelper");
const { sendInteractiveButtons } = require("../utils/buttonHelper");

/**
 * Helper pengiriman aman:
 * Jika dipanggil di dalam grup, respon utama dikirim ke PC (Chat Pribadi) pengguna
 * demi keamanan dan kerahasiaan data (email, kode OTP, token).
 * Lalu di grup diberikan notifikasi mention bahwa pesan sudah terkirim ke PC.
 */
async function sendSecureResponse(arg1, arg2) {
  const context = typeof arg2 === "string" ? { ...arg1, text: arg2 } : arg1;
  const { sock, from, m, isGroup, sender, senderNumber, cleanSender, isOwner, text, buttons, title, footer } = context;

  // Helper pengiriman (dengan tombol jika ada, fallback ke teks biasa)
  const sendToChat = async (targetJid, quotedMsg = null) => {
    if (buttons && Array.isArray(buttons) && buttons.length > 0) {
      try {
        return await sendInteractiveButtons(sock, targetJid, {
          title: title || "✉️ TEMPORARY EMAIL CLARYN",
          text,
          footer: footer || `${config.footer} • Klik tombol aksi di bawah ya!`,
          buttons,
          quoted: quotedMsg
        });
      } catch (eBtn) {
        console.warn("Gagal kirim buttons di tempmail, fallback ke teks biasa:", eBtn.message);
      }
    }
    return await sock.sendMessage(targetJid, { text }, { quoted: quotedMsg });
  };

  if (!isGroup) {
    return await sendToChat(from, m);
  }

  // Tentukan JID pribadi user
  let targetPrivateJid = "";

  const knownOwnerLid = String(config.ownerLid || "143362233520260").replace(/[^0-9]/g, "");
  const ownerNum = String(config.ownerNumber || "6285975216127").replace(/[^0-9]/g, "");
  const isOwnerVerified = Boolean(
    isOwner ||
    senderNumber === ownerNum ||
    senderNumber === knownOwnerLid ||
    (cleanSender && (cleanSender.startsWith(ownerNum) || cleanSender.startsWith(knownOwnerLid))) ||
    (sender && (sender.startsWith(ownerNum) || sender.startsWith(knownOwnerLid)))
  );

  // 1. Jika terkonfirmasi Owner, SELALU kirim ke nomor telepon resmi Owner WhatsApp
  if (isOwnerVerified) {
    targetPrivateJid = `${ownerNum}@s.whatsapp.net`;
  }

  // 2. Jika senderNumber valid, gunakan phoneToJid (sudah mendukung reverse LID)
  if (!targetPrivateJid && senderNumber) {
    targetPrivateJid = phoneToJid(senderNumber);
  }

  // 3. Jika sender berakhiran @s.whatsapp.net
  if (!targetPrivateJid && sender && sender.endsWith("@s.whatsapp.net")) {
    targetPrivateJid = sender;
  }

  // 4. Jika cleanSender berakhiran @s.whatsapp.net
  if (!targetPrivateJid && cleanSender && cleanSender.endsWith("@s.whatsapp.net")) {
    targetPrivateJid = cleanSender;
  }

  // 5. Fallback ke sender / cleanSender
  if (!targetPrivateJid) {
    targetPrivateJid = sender || cleanSender;
  }

  console.log(`[TEMPMAIL SECURE SEND] Target PC JID: ${targetPrivateJid} | Pengirim: ${senderNumber || cleanSender} | Owner: ${isOwnerVerified ? "YA" : "TIDAK"}`);

  let sentToPrivate = false;
  try {
    await sendToChat(targetPrivateJid);
    sentToPrivate = true;
    console.log(`[TEMPMAIL SECURE SEND] ✅ Berhasil terkirim ke PC: ${targetPrivateJid}`);
  } catch (err) {
    console.error(`[TEMPMAIL SECURE SEND] ❌ Gagal mengirim ke ${targetPrivateJid}:`, err.message);
  }

  // Daftar mention di grup (sertakan phone JID dan LID agar tag aktif di semua jenis WhatsApp)
  const mentionJids = [
    targetPrivateJid,
    sender,
    cleanSender,
    senderNumber ? `${senderNumber}@s.whatsapp.net` : null
  ].filter(Boolean);

  if (sentToPrivate) {
    const groupNotice = `
╔════════════════════════════════════╗
   ✧ ✦  Ｔ Ｅ Ｍ Ｐ  Ｍ Ａ Ｉ Ｌ  ✦ ✧
   « Pengiriman Aman via PC »
╚════════════════════════════════════╝

📬 *Informasi Temp Mail Terkirim!*
Halo kak @${senderNumber || "kamu"}, detail akun email sementara / pesan inbox telah Claryn kirimkan langsung ke *Chat Pribadi (PC)* kamu demi menjaga kerahasiaan & keamanan privasi ya! 🔒✨

👉 Silakan buka WhatsApp pribadi kamu untuk melihat detailnya!
`.trim();

    return await sock.sendMessage(from, {
      text: groupNotice,
      mentions: mentionJids
    }, { quoted: m });
  } else {
    const fallbackNotice = `
╔════════════════════════════════════╗
   ✧ ✦  Ｔ Ｅ Ｍ Ｐ  Ｍ Ａ Ｉ Ｌ  ✦ ✧
   « Pemberitahuan Keamanan »
╚════════════════════════════════════╝

⚠️ *Gagal Mengirim ke Chat Pribadi!*
Halo kak @${senderNumber || "kamu"}, Claryn tidak dapat mengirim pesan pribadi ke WhatsApp kamu (kemungkinan setelan privasi kamu belum mengizinkan pesan baru dari bot).

💡 *Solusi:*
Silakan chat nomor bot Claryn secara langsung di chat pribadi (PC), lalu ketik:
*${config.prefix}tempmail*
`.trim();

    return await sock.sendMessage(from, {
      text: fallbackNotice,
      mentions: mentionJids
    }, { quoted: m });
  }
}

module.exports = {
  name: "tempmail",
  aliases: ["tempemail", "email", "mail", "temp-mail"],
  description: "Fitur pembuatan email sementara (Disposable Temp Mail) & pembacaan inbox / OTP aman",
  execute: async (context) => {
    const { sock, from, m, args, isGroup, sender, senderNumber, cleanSender, isOwner } = context;
    const userId = senderNumber || cleanSender;
    const subCmd = (args[0] || "").toLowerCase();

    // 1. SUBCOMMAND: HELP / MENU
    if (subCmd === "help" || subCmd === "bantuan" || subCmd === "menu") {
      const helpText = `
╔════════════════════════════════════╗
   ✧ ✦  Ｔ Ｅ Ｍ Ｐ  Ｍ Ａ Ｉ Ｌ  ✦ ✧
   « Panduan Layanan Email Sementara »
╚════════════════════════════════════╝

╭─「 📌 ＰＥＲＩＮＴＡＨ  ＵＴＡＭＡ 」
│ ⭔ *${config.prefix}tempmail*
│     › _Otomatis buat email baru + password kuat / cek status aktif_
│ ⭔ *${config.prefix}tempmail new* (atau *buat*)
│     › _Generate alamat email baru + password super kuat_
│ ⭔ *${config.prefix}tempmail pass* (atau *pw*)
│     › _Generate password super kuat baru untuk akun aktif_
│ ⭔ *${config.prefix}tempmail inbox* (atau *cek*)
│     › _Lihat daftar surat & kode OTP yang masuk_
│ ⭔ *${config.prefix}tempmail read <nomor/id>*
│     › _Baca isi lengkap surat (contoh: ${config.prefix}tempmail read 1)_
│ ⭔ *${config.prefix}tempmail info*
│     › _Lihat informasi email, password aktif & web inbox_
│ ⭔ *${config.prefix}tempmail delete* (atau *hapus*)
│     › _Hapus sesi email sementara saat ini_
╰───────────────────────────

💡 *Paket Akun Otomatis:*
Setiap kali membuat email sementara, Claryn otomatis membuatkan **Password Super Kuat (16 Karakter Enkripsi)** sehingga kamu bisa langsung mendaftar di situs/layanan apa pun tanpa repot memikirkan password! 🔑✨

🔒 *Keamanan & Privasi:*
Saat digunakan di dalam grup WhatsApp, Claryn akan selalu mengirimkan isi email, password, dan pesan ke *Chat Pribadi (PC)* kamu agar kode OTP dan data pentingmu tetap aman dari orang lain! ✨

${config.footer}
`.trim();

      return await sendSecureResponse({
        sock, from, m, isGroup, sender, senderNumber, cleanSender,
        text: helpText,
        title: "✉️ PANDUAN TEMP MAIL CLARYN",
        buttons: [
          {
            name: "quick_reply",
            buttonParamsJson: {
              display_text: "🔄 Buat Email Baru",
              id: `${config.prefix}tempmail new`
            }
          },
          {
            name: "quick_reply",
            buttonParamsJson: {
              display_text: "📥 Cek Kotak Masuk",
              id: `${config.prefix}tempmail inbox`
            }
          },
          {
            name: "quick_reply",
            buttonParamsJson: {
              display_text: "🌸 Menu Utama",
              id: `${config.prefix}menu`
            }
          }
        ]
      });
    }

    // 2. SUBCOMMAND: DELETE / HAPUS / RESET
    if (subCmd === "delete" || subCmd === "hapus" || subCmd === "reset" || subCmd === "clear") {
      const existing = getUserTempmail(userId);
      if (!existing) {
        const noSessionText = `
╔════════════════════════════════════╗
   ✧ ✦  Ｔ Ｅ Ｍ Ｐ  Ｍ Ａ Ｉ Ｌ  ✦ ✧
   « Hapus Sesi Email »
╚════════════════════════════════════╝

ℹ️ Kamu belum memiliki sesi email sementara yang aktif.
Ketik *${config.prefix}tempmail new* untuk membuat email sementara baru! ✨

${config.footer}
`.trim();
        return await sendSecureResponse({
          sock, from, m, isGroup, sender, senderNumber, cleanSender,
          text: noSessionText,
          buttons: [
            {
              name: "quick_reply",
              buttonParamsJson: {
                display_text: "🔄 Buat Email Baru",
                id: `${config.prefix}tempmail new`
              }
            },
            {
              name: "quick_reply",
              buttonParamsJson: {
                display_text: "🌸 Menu Utama",
                id: `${config.prefix}menu`
              }
            }
          ]
        });
      }

      deleteUserTempmail(userId);
      const deletedText = `
╔════════════════════════════════════╗
   ✧ ✦  Ｔ Ｅ Ｍ Ｐ  Ｍ Ａ Ｉ Ｌ  ✦ ✧
   « Hapus Sesi Email »
╚════════════════════════════════════╝

✅ *Sesi Temp Mail Berhasil Dihapus!*
Email sebelumnya (*${existing.address}*) telah dihapus dari sesi akun kamu.

💡 Ketik *${config.prefix}tempmail new* kapan pun kamu butuh email baru! ✨

${config.footer}
`.trim();
      return await sendSecureResponse({
        sock, from, m, isGroup, sender, senderNumber, cleanSender,
        text: deletedText,
        buttons: [
          {
            name: "quick_reply",
            buttonParamsJson: {
              display_text: "🔄 Buat Email Baru",
              id: `${config.prefix}tempmail new`
            }
          },
          {
            name: "quick_reply",
            buttonParamsJson: {
              display_text: "🌸 Menu Utama",
              id: `${config.prefix}menu`
            }
          }
        ]
      });
    }

    // 2.5. SUBCOMMAND: PASS / PASSWORD / PW (Generate Ulang Password Super Kuat)
    if (subCmd === "pass" || subCmd === "password" || subCmd === "pw" || subCmd === "keygen") {
      let existing = getUserTempmail(userId);
      if (!existing) {
        const noSessionText = `
╔════════════════════════════════════╗
   ✧ ✦  Ｔ Ｅ Ｍ Ｐ  Ｍ Ａ Ｉ Ｌ  ✦ ✧
   « Password Generator »
╚════════════════════════════════════╝

⚠️ *Belum Ada Email Sementara Aktif!*
Ketik *${config.prefix}tempmail new* untuk membuat akun email baru sekaligus password super kuat otomatis! ✨

${config.footer}
`.trim();
        return await sendSecureResponse({
          sock, from, m, isGroup, sender, senderNumber, cleanSender,
          text: noSessionText,
          buttons: [
            {
              name: "quick_reply",
              buttonParamsJson: {
                display_text: "🔄 Buat Email Baru",
                id: `${config.prefix}tempmail new`
              }
            },
            {
              name: "quick_reply",
              buttonParamsJson: {
                display_text: "🌸 Menu Utama",
                id: `${config.prefix}menu`
              }
            }
          ]
        });
      }

      const pwData = generateSuperStrongPassword(16);
      existing = updateUserTempmailPassword(userId, pwData.password);

      const passText = `
╔════════════════════════════════════╗
   ✧ ✦  Ｔ Ｅ Ｍ Ｐ  Ｍ Ａ Ｉ Ｌ  ✦ ✧
   « Password Super Kuat Baru »
╚════════════════════════════════════╝

🔑 *Password Berhasil Diperbarui!*

╭─「 📧 ＡＫＵＮ  ＥＭＡＩＬ  ＫＡＭＵ 」
│ ⭔ ✉️ *Alamat:*
│   \`${existing.address}\`
│
│ ⭔ 🔑 *Password Baru:*
│   \`${pwData.password}\`
│
│ ⭔ 🛡️ *Tingkat Keamanan:* ${pwData.strength} (${pwData.entropyBits} bit)
│ ⭔ ⏳ *Masa Berlaku:* ${formatRemainingTime(existing.expiresAt)}
╰───────────────────────────

╭─「 📋 ＳＡＬＩＮ  ＣＥＰＡＴ 」
│ ✉️ *Email:*
${existing.address}
│
│ 🔑 *Password Baru:*
${pwData.password}
╰───────────────────────────

💡 Gunakan kombinasi di atas untuk mendaftar layanan tanpa khawatir password bocor! ✨

${config.footer}
`.trim();

      return await sendSecureResponse({
        sock, from, m, isGroup, sender, senderNumber, cleanSender,
        text: passText,
        title: "🔑 PASSWORD BARU TEMP MAIL",
        buttons: [
          {
            name: "cta_copy",
            buttonParamsJson: {
              display_text: "🔑 Salin Password",
              copy_code: pwData.password
            }
          },
          {
            name: "quick_reply",
            buttonParamsJson: {
              display_text: "📥 Cek Kotak Masuk",
              id: `${config.prefix}tempmail inbox`
            }
          },
          {
            name: "quick_reply",
            buttonParamsJson: {
              display_text: "🌸 Menu Utama",
              id: `${config.prefix}menu`
            }
          }
        ]
      });
    }

    // 3. SUBCOMMAND: READ / BACA / DETAIL <NOMOR / ID>
    if (subCmd === "read" || subCmd === "baca" || subCmd === "detail" || subCmd === "open") {
      const existing = getUserTempmail(userId);
      if (!existing || !existing.accessToken) {
        const noSessionText = `
╔════════════════════════════════════╗
   ✧ ✦  Ｔ Ｅ Ｍ Ｐ  Ｍ Ａ Ｉ Ｌ  ✦ ✧
   « Baca Pesan Masuk »
╚════════════════════════════════════╝

⚠️ *Belum Ada Email Aktif!*
Kamu belum memiliki alamat email sementara yang aktif.
Ketik *${config.prefix}tempmail new* untuk membuatnya terlebih dahulu! ✨

${config.footer}
`.trim();
        return await sendSecureResponse({
          sock, from, m, isGroup, sender, senderNumber, cleanSender,
          text: noSessionText
        });
      }

      const targetIdOrIndex = args[1];
      if (!targetIdOrIndex) {
        const missingArgText = `
╔════════════════════════════════════╗
   ✧ ✦  Ｔ Ｅ Ｍ Ｐ  Ｍ Ａ Ｉ Ｌ  ✦ ✧
   « Baca Pesan Masuk »
╚════════════════════════════════════╝

⚠️ *Format Perintah Kurang Lengkap!*
Harap sertakan nomor urut pesan atau ID pesan yang ingin dibaca.

Contoh Penggunaan:
• *${config.prefix}tempmail read 1*  _(Membaca pesan urutan ke-1)_
• *${config.prefix}tempmail read 2*  _(Membaca pesan urutan ke-2)_

💡 Ketik *${config.prefix}tempmail inbox* terlebih dahulu untuk melihat daftar pesan yang masuk.

${config.footer}
`.trim();
        return await sendSecureResponse({
          sock, from, m, isGroup, sender, senderNumber, cleanSender,
          text: missingArgText
        });
      }

      // Cari di cache pesan user terlebih dahulu
      let cached = getCachedMessage(userId, targetIdOrIndex);

      // Jika belum ada di cache dan input berupa angka, auto-sync inbox terbaru
      if (!cached && /^\d+$/.test(targetIdOrIndex.trim())) {
        try {
          const freshInbox = await getInboxMessages(existing.accessToken);
          if (freshInbox.success && Array.isArray(freshInbox.messages)) {
            updateCachedMessages(userId, freshInbox.messages);
            cached = getCachedMessage(userId, targetIdOrIndex);
          }
        } catch {
          // Abaikan jika error jaringan
        }
      }

      // Jika masih tidak ditemukan untuk indeks angka
      if (!cached && /^\d+$/.test(targetIdOrIndex.trim())) {
        const notFoundText = `
╔════════════════════════════════════╗
   ✧ ✦  Ｔ Ｅ Ｍ Ｐ  Ｍ Ａ Ｉ Ｌ  ✦ ✧
   « Pesan Tidak Ditemukan »
╚════════════════════════════════════╝

⚠️ *Pesan Urutan #${targetIdOrIndex} Tidak Ditemukan!*
Kotak masuk kamu belum memiliki pesan di urutan tersebut.

💡 *Tips:*
Ketik *${config.prefix}tempmail inbox* untuk melihat daftar semua surat yang tersedia!

${config.footer}
`.trim();
        return await sendSecureResponse({
          sock, from, m, isGroup, sender, senderNumber, cleanSender,
          text: notFoundText
        });
      }

      let realMessageId = cached ? cached.id : targetIdOrIndex;

      // Ambil detail pesan dari API
      const result = await getMessageDetail(existing.accessToken, realMessageId);

      if (!result.success) {
        const errorText = `
╔════════════════════════════════════╗
   ✧ ✦  Ｔ Ｅ Ｍ Ｐ  Ｍ Ａ Ｉ Ｌ  ✦ ✧
   « Detail Pesan Masuk »
╚════════════════════════════════════╝

❌ *Gagal Membaca Pesan!*
Alasan: ${result.error || "Pesan tidak ditemukan atau telah kedaluwarsa."}

💡 Pastikan kamu sudah mengetik *${config.prefix}tempmail inbox* untuk memperbarui daftar pesan terbaru.

${config.footer}
`.trim();
        return await sendSecureResponse({
          sock, from, m, isGroup, sender, senderNumber, cleanSender,
          text: errorText
        });
      }

      const msgData = result.message || {};
      const subject = msgData.subject || cached?.subject || "(Tanpa Subjek)";
      const fromSender = msgData.from?.text || msgData.from?.address || msgData.from || cached?.from || "Tidak Diketahui";
      const toRecipient = msgData.to?.text || msgData.to?.address || msgData.to || existing.address;
      const dateWIB = formatTimeWIB(msgData.createdAt || msgData.date || cached?.createdAt);
      const rawBody = msgData.text || (msgData.html ? cleanEmailHtml(msgData.html) : "") || msgData.content || "(Pesan tidak memiliki isi teks)";

      // Ekstraksi kode OTP sederhana jika ada (4-8 digit angka)
      const otpMatch = rawBody.match(/\b\d{4,8}\b/);
      const otpHighlight = otpMatch ? `\n🔑 *Terdeteksi Kode/Angka:* \`${otpMatch[0]}\`\n` : "";

      const readText = `
╔════════════════════════════════════╗
   ✧ ✦  Ｄ Ｅ Ｔ Ａ Ｉ Ｌ  ＰＥＳＡＮ  ✦ ✧
   « Surat Masuk Temp Mail »
╚════════════════════════════════════╝

╭─「 📋 ＩＮＦＯＲＭＡＳＩ  ＳＵＲＡＴ 」
│ ⭔ 🏷️ *Subjek:* ${subject}
│ ⭔ 👤 *Dari:* ${fromSender}
│ ⭔ ✉️ *Tujuan:* ${toRecipient}
│ ⭔ 🕒 *Waktu:* ${dateWIB}
│ ⭔ 🆔 *ID Pesan:* ${msgData.id || realMessageId}
╰───────────────────────────
${otpHighlight}
╭─「 📝 ＩＳＩ  ＰＥＳＡＮ 」
${rawBody}
╰───────────────────────────

💡 Ketik *${config.prefix}tempmail inbox* untuk kembali ke daftar kotak masuk.

${config.footer}
`.trim();

      const readButtons = [];
      if (otpMatch) {
        readButtons.push({
          name: "cta_copy",
          buttonParamsJson: {
            display_text: `🔑 Salin OTP (${otpMatch[0]})`,
            copy_code: otpMatch[0]
          }
        });
      }
      readButtons.push(
        {
          name: "quick_reply",
          buttonParamsJson: {
            display_text: "📥 Cek Kotak Masuk",
            id: `${config.prefix}tempmail inbox`
          }
        },
        {
          name: "quick_reply",
          buttonParamsJson: {
            display_text: "🔄 Buat Email Baru",
            id: `${config.prefix}tempmail new`
          }
        },
        {
          name: "quick_reply",
          buttonParamsJson: {
            display_text: "🌸 Menu Utama",
            id: `${config.prefix}menu`
          }
        }
      );

      return await sendSecureResponse({
        sock, from, m, isGroup, sender, senderNumber, cleanSender,
        text: readText,
        title: "📨 DETAIL PESAN MASUK",
        buttons: readButtons
      });
    }

    // 4. SUBCOMMAND: INBOX / CEK / CHECK / PESAN / LIST
    if (subCmd === "inbox" || subCmd === "cek" || subCmd === "check" || subCmd === "pesan" || subCmd === "list") {
      const existing = getUserTempmail(userId);
      if (!existing || !existing.accessToken) {
        const noSessionText = `
╔════════════════════════════════════╗
   ✧ ✦  Ｉ Ｎ Ｂ Ｏ Ｘ  Ｍ Ａ Ｉ Ｌ  ✦ ✧
   « Kotak Masuk Surat Sementara »
╚════════════════════════════════════╝

⚠️ *Belum Ada Email Aktif!*
Kamu belum memiliki alamat email sementara yang aktif.
Ketik *${config.prefix}tempmail new* untuk membuatnya sekarang juga! ✨

${config.footer}
`.trim();
        return await sendSecureResponse({
          sock, from, m, isGroup, sender, senderNumber, cleanSender,
          text: noSessionText,
          buttons: [
            {
              name: "quick_reply",
              buttonParamsJson: {
                display_text: "🔄 Buat Email Baru",
                id: `${config.prefix}tempmail new`
              }
            },
            {
              name: "quick_reply",
              buttonParamsJson: {
                display_text: "🌸 Menu Utama",
                id: `${config.prefix}menu`
              }
            }
          ]
        });
      }

      // Ambil inbox dari API
      const result = await getInboxMessages(existing.accessToken);

      if (!result.success) {
        if (result.expired) {
          deleteUserTempmail(userId);
          const expiredText = `
╔════════════════════════════════════╗
   ✧ ✦  Ｉ Ｎ Ｂ Ｏ Ｘ  Ｍ Ａ Ｉ Ｌ  ✦ ✧
   « Kotak Masuk Surat Sementara »
╚════════════════════════════════════╝

⚠️ *Email Sudah Kedaluwarsa!*
Alamat email sementara kamu (*${existing.address}*) sudah tidak aktif atau kedaluwarsa di server.

💡 Sesi telah dibersihkan otomatis. Silakan ketik:
*${config.prefix}tempmail new* untuk membuat alamat baru! ✨

${config.footer}
`.trim();
          return await sendSecureResponse({
            sock, from, m, isGroup, sender, senderNumber, cleanSender,
            text: expiredText,
            buttons: [
              {
                name: "quick_reply",
                buttonParamsJson: {
                  display_text: "🔄 Buat Email Baru",
                  id: `${config.prefix}tempmail new`
                }
              },
              {
                name: "quick_reply",
                buttonParamsJson: {
                  display_text: "🌸 Menu Utama",
                  id: `${config.prefix}menu`
                }
              }
            ]
          });
        }

        const errText = `
╔════════════════════════════════════╗
   ✧ ✦  Ｉ Ｎ Ｂ Ｏ Ｘ  Ｍ Ａ Ｉ Ｌ  ✦ ✧
   « Kotak Masuk Surat Sementara »
╚════════════════════════════════════╝

❌ *Gagal Mengambil Inbox:* ${result.error}
Silakan coba lagi beberapa saat lagi dengan *${config.prefix}tempmail inbox*.

${config.footer}
`.trim();
        return await sendSecureResponse({
          sock, from, m, isGroup, sender, senderNumber, cleanSender,
          text: errText,
          buttons: [
            {
              name: "quick_reply",
              buttonParamsJson: {
                display_text: "🔄 Coba Lagi Inbox",
                id: `${config.prefix}tempmail inbox`
              }
            },
            {
              name: "quick_reply",
              buttonParamsJson: {
                display_text: "🌸 Menu Utama",
                id: `${config.prefix}menu`
              }
            }
          ]
        });
      }

      const messages = result.messages || [];
      // Simpan ke cache agar user bisa mengetik ".tempmail read 1"
      updateCachedMessages(userId, messages);

      if (messages.length === 0) {
        const emptyInboxText = `
╔════════════════════════════════════╗
   ✧ ✦  Ｉ Ｎ Ｂ Ｏ Ｘ  Ｍ Ａ Ｉ Ｌ  ✦ ✧
   « Kotak Masuk Surat Sementara »
╚════════════════════════════════════╝

╭─「 📧 ＩＮＦＯ  ＥＭＡＩＬ 」
│ ⭔ ✉️ *Alamat:* ${existing.address}
│ ⭔ ⏳ *Status:* Aktif (${formatRemainingTime(existing.expiresAt)})
│ ⭔ 📬 *Total Pesan:* 0 Pesan
╰───────────────────────────

📭 *Kotak Masuk Masih Kosong!*
Belum ada email atau kode verifikasi yang masuk ke alamat email ini.

💡 *Tips:*
Kirim email atau minta kode OTP ke alamat di atas, lalu ketik:
*${config.prefix}tempmail inbox* untuk mengecek kembali!

🌐 *Web Inbox:* ${existing.inboxUrl || "-"}

${config.footer}
`.trim();
        return await sendSecureResponse({
          sock, from, m, isGroup, sender, senderNumber, cleanSender,
          text: emptyInboxText,
          title: "📭 KOTAK MASUK KOSONG",
          buttons: [
            {
              name: "quick_reply",
              buttonParamsJson: {
                display_text: "🔄 Refresh Inbox",
                id: `${config.prefix}tempmail inbox`
              }
            },
            {
              name: "quick_reply",
              buttonParamsJson: {
                display_text: "🔄 Buat Email Baru",
                id: `${config.prefix}tempmail new`
              }
            },
            {
              name: "quick_reply",
              buttonParamsJson: {
                display_text: "🌸 Menu Utama",
                id: `${config.prefix}menu`
              }
            }
          ]
        });
      }

      // Jika ada pesan
      let messageListStr = "";
      messages.forEach((msg, idx) => {
        const num = idx + 1;
        const senderName = msg.from?.text || msg.from?.address || msg.from || "Pengirim Tidak Dikenal";
        const subject = msg.subject || "(Tanpa Subjek)";
        const timeStr = formatTimeWIB(msg.createdAt || msg.date || msg.receivedAt);
        messageListStr += `│ 📨 *[${num}] ${subject}*\n`;
        messageListStr += `│    › *Dari:* ${senderName}\n`;
        messageListStr += `│    › *Waktu:* ${timeStr}\n`;
        messageListStr += `│    › *Baca:* ketik _${config.prefix}tempmail read ${num}_\n`;
        if (idx < messages.length - 1) messageListStr += `│\n`;
      });

      const inboxText = `
╔════════════════════════════════════╗
   ✧ ✦  Ｉ Ｎ Ｂ Ｏ Ｘ  Ｍ Ａ Ｉ Ｌ  ✦ ✧
   « Kotak Masuk Surat Sementara »
╚════════════════════════════════════╝

╭─「 📧 ＩＮＦＯ  ＥＭＡＩＬ 」
│ ⭔ ✉️ *Alamat:* ${existing.address}
│ ⭔ 📬 *Total Pesan:* ${messages.length} Pesan Masuk
╰───────────────────────────

╭─「 📥 ＤＡＦＴＡＲ  ＰＥＳＡＮ 」
${messageListStr}
╰───────────────────────────

💡 *Cara Membaca:*
Klik tombol pesan di bawah untuk membaca isi surat lengkap atau menyalin kode OTP!

🌐 *Web Inbox:* ${existing.inboxUrl || "-"}

${config.footer}
`.trim();

      const inboxButtons = [];
      if (messages.length <= 3) {
        messages.forEach((msg, idx) => {
          inboxButtons.push({
            name: "quick_reply",
            buttonParamsJson: {
              display_text: `📨 Baca Pesan ${idx + 1}`,
              id: `${config.prefix}tempmail read ${idx + 1}`
            }
          });
        });
      } else {
        const rows = messages.slice(0, 10).map((msg, idx) => ({
          header: `Pesan #${idx + 1}`,
          title: (msg.subject || "Pesan Masuk").slice(0, 24),
          description: (msg.from?.text || msg.from?.address || "Pengirim").slice(0, 50),
          id: `${config.prefix}tempmail read ${idx + 1}`
        }));
        inboxButtons.push({
          name: "single_select",
          buttonParamsJson: {
            title: "📥 BUKA PESAN MASUK",
            sections: [{ title: "Daftar Pesan Masuk", rows }]
          }
        });
      }

      inboxButtons.push(
        {
          name: "quick_reply",
          buttonParamsJson: {
            display_text: "🔄 Refresh Inbox",
            id: `${config.prefix}tempmail inbox`
          }
        },
        {
          name: "quick_reply",
          buttonParamsJson: {
            display_text: "🌸 Menu Utama",
            id: `${config.prefix}menu`
          }
        }
      );

      return await sendSecureResponse({
        sock, from, m, isGroup, sender, senderNumber, cleanSender,
        text: inboxText,
        title: "📬 KOTAK MASUK SURAT",
        buttons: inboxButtons
      });
    }

    // 5. SUBCOMMAND: INFO / STATUS / ME
    if (subCmd === "info" || subCmd === "status" || subCmd === "me") {
      let existing = getUserTempmail(userId);
      if (!existing) {
        const noSessionText = `
╔════════════════════════════════════╗
   ✧ ✦  Ｔ Ｅ Ｍ Ｐ  Ｍ Ａ Ｉ Ｌ  ✦ ✧
   « Status Email Sementara »
╚════════════════════════════════════╝

ℹ️ Kamu belum memiliki email sementara yang aktif.
Ketik *${config.prefix}tempmail new* untuk membuat email sekarang juga! ✨

${config.footer}
`.trim();
        return await sendSecureResponse({
          sock, from, m, isGroup, sender, senderNumber, cleanSender,
          text: noSessionText
        });
      }

      // Pastikan password tersedia untuk akun aktif
      if (!existing.password) {
        const autoPw = generateSuperStrongPassword(16);
        existing = updateUserTempmailPassword(userId, autoPw.password);
      }

      const expiryStr = formatTimeWIB(existing.expiresAt);
      const remainingStr = formatRemainingTime(existing.expiresAt);
      const cachedCount = Array.isArray(existing.cachedMessages) ? existing.cachedMessages.length : 0;

      const infoText = `
╔════════════════════════════════════╗
   ✧ ✦  Ｔ Ｅ Ｍ Ｐ  Ｍ Ａ Ｉ Ｌ  ✦ ✧
   « Status Email Sementara »
╚════════════════════════════════════╝

╭─「 📧 ＡＫＵＮ  ＥＭＡＩＬ  ＡＫＴＩＦ 」
│ ⭔ ✉️ *Alamat:*
│   \`${existing.address}\`
│
│ ⭔ 🔑 *Password (Super Strong):*
│   \`${existing.password}\`
│
│ ⭔ ⏳ *Masa Berlaku:* ${expiryStr} (${remainingStr})
│ ⭔ 📬 *Pesan Terakhir:* ${cachedCount} pesan
│ ⭔ 🌐 *Web Inbox:*
│   ${existing.inboxUrl || "-"}
╰───────────────────────────

╭─「 📋 ＳＡＬＩＮ  ＣＥＰＡＴ 」
│ ✉️ *Email:*
${existing.address}
│
│ 🔑 *Password:*
${existing.password}
╰───────────────────────────

╭─「 💡 ＰＥＮＧＧＵＮＡＡＮ 」
│ ⭔ Ketik *${config.prefix}tempmail inbox* untuk cek pesan masuk.
│ ⭔ Ketik *${config.prefix}tempmail read 1* untuk baca pesan #1.
│ ⭔ Ketik *${config.prefix}tempmail pass* untuk ganti password baru.
│ ⭔ Ketik *${config.prefix}tempmail new* untuk ganti email baru.
│ ⭔ Ketik *${config.prefix}tempmail delete* untuk menghapus sesi.
╰───────────────────────────

${config.footer}
`.trim();

      return await sendSecureResponse({
        sock, from, m, isGroup, sender, senderNumber, cleanSender,
        text: infoText,
        buttons: [
          {
            name: "cta_copy",
            buttonParamsJson: {
              display_text: "📋 Salin Email",
              copy_code: existing.address
            }
          },
          {
            name: "cta_copy",
            buttonParamsJson: {
              display_text: "🔑 Salin Password",
              copy_code: existing.password
            }
          },
          {
            name: "quick_reply",
            buttonParamsJson: {
              display_text: "📥 Cek Kotak Masuk",
              id: `${config.prefix}tempmail inbox`
            }
          },
          {
            name: "quick_reply",
            buttonParamsJson: {
              display_text: "🔄 Buat Email Baru",
              id: `${config.prefix}tempmail new`
            }
          }
        ]
      });
    }

    // 6. SUBCOMMAND: NEW / CREATE / BUAT / BARU
    // ATAU: Pemanggilan tanpa argumen jika belum punya email aktif
    let existing = getUserTempmail(userId);
    const wantsNew = subCmd === "new" || subCmd === "create" || subCmd === "buat" || subCmd === "baru";

    if (wantsNew || !existing) {
      // Buat akun baru via API
      const result = await createTempmail();

      if (!result.success) {
        const errorText = `
╔════════════════════════════════════╗
   ✧ ✦  Ｔ Ｅ Ｍ Ｐ  Ｍ Ａ Ｉ Ｌ  ✦ ✧
   « Gagal Membuat Email »
╚════════════════════════════════════╝

❌ Terjadi kesalahan saat menghubungi server temp mail:
${result.error || "Layanan sedang sibuk."}

Silakan coba lagi beberapa saat lagi ya kak! 🙏

${config.footer}
`.trim();
        return await sendSecureResponse({
          sock, from, m, isGroup, sender, senderNumber, cleanSender,
          text: errorText
        });
      }

      // Generate password super kuat otomatis
      const pwData = generateSuperStrongPassword(16);

      // Simpan ke database manager beserta passwordnya
      const saved = saveUserTempmail(userId, {
        ...result.data,
        password: pwData.password
      });
      if (!saved) {
        const errorText = `
╔════════════════════════════════════╗
   ✧ ✦  Ｔ Ｅ Ｍ Ｐ  Ｍ Ａ Ｉ Ｌ  ✦ ✧
   « Gagal Membuat Email »
╚════════════════════════════════════╝

❌ Email berhasil dibuat di server, tapi gagal disimpan di sesi kamu.

Silakan coba lagi beberapa saat lagi ya kak! 🙏

${config.footer}
`.trim();
        return await sendSecureResponse({
          sock, from, m, isGroup, sender, senderNumber, cleanSender,
          text: errorText
        });
      }
      const expiryStr = formatTimeWIB(saved.expiresAt);
      const remainingStr = formatRemainingTime(saved.expiresAt);

      const createdText = `
╔════════════════════════════════════╗
   ✧ ✦  Ｔ Ｅ Ｍ Ｐ  Ｍ Ａ Ｉ Ｌ  ✦ ✧
   « Akun Email & Password Siap Pakai »
╚════════════════════════════════════╝

🎉 *Email Sementara & Password Berhasil Dibuat!*

╭─「 📧 ＡＫＵＮ  ＥＭＡＩＬ  ＫＡＭＵ 」
│ ⭔ ✉️ *Alamat Email:*
│   \`${saved.address}\`
│
│ ⭔ 🔑 *Password (Super Strong):*
│   \`${saved.password}\`
│
│ ⭔ 🛡️ *Tingkat Keamanan:* ${pwData.strength} (${pwData.entropyBits} bit)
│ ⭔ ⏳ *Masa Aktif:* ${expiryStr} (${remainingStr})
│ ⭔ 🌐 *Web Inbox:*
│   ${saved.inboxUrl || "-"}
╰───────────────────────────

╭─「 📋 ＳＡＬＩＮ  ＣＥＰＡＴ 」
│ ✉️ *Email:*
${saved.address}
│
│ 🔑 *Password:*
${saved.password}
╰───────────────────────────

╭─「 💡 ＣＡＲＡ  ＰＥＮＧＧＵＮＡＡＮ 」
│ 1️⃣ Salin email & password di atas untuk mendaftar di web / aplikasi.
│ 2️⃣ Ketik *${config.prefix}tempmail inbox* untuk mengecek OTP / pesan.
│ 3️⃣ Ketik *${config.prefix}tempmail read 1* untuk membaca surat masuk.
│ 4️⃣ Ketik *${config.prefix}tempmail pass* jika ingin ganti password baru.
│ 5️⃣ Ketik *${config.prefix}tempmail delete* jika sudah selesai digunakan.
╰───────────────────────────

🔒 *Catatan Privasi:*
Data email & password ini disimpan khusus untuk nomor kamu secara aman dan rahasia! ✨

${config.footer}
`.trim();

      return await sendSecureResponse({
        sock, from, m, isGroup, sender, senderNumber, cleanSender,
        text: createdText,
        buttons: [
          {
            name: "cta_copy",
            buttonParamsJson: {
              display_text: "📋 Salin Email",
              copy_code: saved.address
            }
          },
          {
            name: "cta_copy",
            buttonParamsJson: {
              display_text: "🔑 Salin Password",
              copy_code: saved.password
            }
          },
          {
            name: "quick_reply",
            buttonParamsJson: {
              display_text: "📥 Cek Kotak Masuk",
              id: `${config.prefix}tempmail inbox`
            }
          },
          {
            name: "quick_reply",
            buttonParamsJson: {
              display_text: "🔄 Buat Email Baru",
              id: `${config.prefix}tempmail new`
            }
          }
        ]
      });
    }

    // 7. DEFAULT JIKA SUDAH PUNYA EMAIL AKTIF DAN HANYA KETIK ".tempmail"
    // Pastikan akun aktif memiliki password (generate jika sesi lama belum ada)
    if (!existing.password) {
      const autoPw = generateSuperStrongPassword(16);
      existing = updateUserTempmailPassword(userId, autoPw.password);
    }

    const expiryStr = formatTimeWIB(existing.expiresAt);
    const remainingStr = formatRemainingTime(existing.expiresAt);

    // Ambil info inbox terkini secara otomatis
    let messageStatusStr = "Ketik *.tempmail inbox* untuk mengecek.";
    try {
      const inboxCheck = await getInboxMessages(existing.accessToken);
      if (inboxCheck.success) {
        const count = inboxCheck.messages.length;
        messageStatusStr = count > 0 ? `Terdapat *${count} pesan* masuk! 📬` : "Belum ada pesan masuk (0 pesan).";
        updateCachedMessages(userId, inboxCheck.messages);
      }
    } catch {
      // ignore
    }

    const defaultText = `
╔════════════════════════════════════╗
   ✧ ✦  Ｔ Ｅ Ｍ Ｐ  Ｍ Ａ Ｉ Ｌ  ✦ ✧
   « Status Email Sementara Aktif »
╚════════════════════════════════════╝

╭─「 📧 ＡＫＵＮ  ＥＭＡＩＬ  ＡＫＴＩＦ 」
│ ⭔ ✉️ *Alamat:*
│   \`${existing.address}\`
│
│ ⭔ 🔑 *Password (Super Strong):*
│   \`${existing.password}\`
│
│ ⭔ ⏳ *Masa Aktif:* ${expiryStr} (${remainingStr})
│ ⭔ 📬 *Status Inbox:* ${messageStatusStr}
│ ⭔ 🌐 *Web Inbox:*
│   ${existing.inboxUrl || "-"}
╰───────────────────────────

╭─「 📋 ＳＡＬＩＮ  ＣＥＰＡＴ 」
│ ✉️ *Email:*
${existing.address}
│
│ 🔑 *Password:*
${existing.password}
╰───────────────────────────

╭─「 ⚡ ＡＫＳＩ  ＣＥＰＡＴ 」
│ ⭔ *${config.prefix}tempmail inbox* › Cek kotak masuk / kode OTP
│ ⭔ *${config.prefix}tempmail read 1* › Baca pesan urutan ke-1
│ ⭔ *${config.prefix}tempmail pass* › Ganti password super kuat baru
│ ⭔ *${config.prefix}tempmail new* › Buat alamat email baru
│ ⭔ *${config.prefix}tempmail delete* › Hapus sesi email ini
╰───────────────────────────

${config.footer}
`.trim();

    return await sendSecureResponse({
      sock, from, m, isGroup, sender, senderNumber, cleanSender,
      text: defaultText,
      buttons: [
        {
          name: "cta_copy",
          buttonParamsJson: {
            display_text: "📋 Salin Email",
            copy_code: existing.address
          }
        },
        {
          name: "cta_copy",
          buttonParamsJson: {
            display_text: "🔑 Salin Password",
            copy_code: existing.password
          }
        },
        {
          name: "quick_reply",
          buttonParamsJson: {
            display_text: "📥 Cek Kotak Masuk",
            id: `${config.prefix}tempmail inbox`
          }
        },
        {
          name: "quick_reply",
          buttonParamsJson: {
            display_text: "🔄 Buat Email Baru",
            id: `${config.prefix}tempmail new`
          }
        }
      ]
    });
  }
};
