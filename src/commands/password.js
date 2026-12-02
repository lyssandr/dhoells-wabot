const config = require("../../config");
const { phoneToJid } = require("../utils/jidHelper");
const { generateSuperStrongPassword } = require("../utils/passwordHelper");
const { sendInteractiveButtons } = require("../utils/buttonHelper");

/**
 * Helper pengiriman aman untuk password generator:
 * Jika di grup, kirimkan hasil password ke PC agar tidak terbaca oleh anggota lain di grup.
 */
async function sendSecurePasswordResponse(context) {
  const { sock, from, m, isGroup, sender, senderNumber, cleanSender, isOwner, text, pwData } = context;

  const pwButtons = [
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
        display_text: "🔄 Buat Lagi (24 Char)",
        id: `${config.prefix}pw 24`
      }
    },
    {
      name: "quick_reply",
      buttonParamsJson: {
        display_text: "✉️ Temp Mail Baru",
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
  ];

  if (!isGroup) {
    try {
      return await sendInteractiveButtons(sock, from, {
        title: "🔐 PASSWORD GENERATOR CSPRNG",
        text,
        buttons: pwButtons,
        quoted: m
      });
    } catch {
      return await sock.sendMessage(from, { text }, { quoted: m });
    }
  }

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

  if (isOwnerVerified) {
    targetPrivateJid = `${ownerNum}@s.whatsapp.net`;
  } else if (senderNumber) {
    targetPrivateJid = phoneToJid(senderNumber);
  } else if (sender && sender.endsWith("@s.whatsapp.net")) {
    targetPrivateJid = sender;
  } else {
    targetPrivateJid = sender || cleanSender;
  }

  let sentToPrivate = false;
  try {
    await sendInteractiveButtons(sock, targetPrivateJid, {
      title: "🔐 PASSWORD SUPER KUAT (PC)",
      text,
      buttons: pwButtons
    });
    sentToPrivate = true;
  } catch (err) {
    try {
      await sock.sendMessage(targetPrivateJid, { text });
      sentToPrivate = true;
    } catch (e2) {
      console.error(`[PASSWORD SECURE SEND] Gagal kirim ke ${targetPrivateJid}:`, err.message);
    }
  }

  const mentionJids = [targetPrivateJid, sender, cleanSender].filter(Boolean);

  if (sentToPrivate) {
    const groupNotice = `
╔════════════════════════════════════╗
   ✧ ✦  Ｐ Ａ Ｓ Ｓ Ｗ Ｏ Ｒ Ｄ  ✦ ✧
   « Pengiriman Aman via PC »
╚════════════════════════════════════╝

🔐 *Password Super Kuat Terkirim!*
Halo kak @${senderNumber || "kamu"}, password baru dengan enkripsi CSPRNG telah Claryn kirimkan langsung ke *Chat Pribadi (PC)* kamu demi menjaga privasi & keamanan! 🔒✨

👉 Silakan cek WhatsApp pribadi kamu ya!
`.trim();

    const groupButtons = [
      {
        name: "quick_reply",
        buttonParamsJson: {
          display_text: "🔄 Password 16 Char",
          id: `${config.prefix}pw 16`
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
        title: "🔐 NOTIFIKASI PENGIRIMAN AMAN",
        text: groupNotice,
        buttons: groupButtons,
        quoted: m
      });
    } catch {
      return await sock.sendMessage(from, {
        text: groupNotice,
        mentions: mentionJids
      }, { quoted: m });
    }
  } else {
    return await sock.sendMessage(from, { text }, { quoted: m });
  }
}

module.exports = {
  name: "password",
  aliases: ["pw", "pass", "keygen", "passgen"],
  description: "Generator password super kuat berbasis CSPRNG (kriptografi aman) dengan entropi tinggi",
  execute: async ({
    sock,
    from,
    m,
    args,
    text,
    isGroup,
    isOwner,
    sender,
    senderNumber,
    cleanSender
  }) => {
    // Ambil parameter panjang karakter opsional (contoh: .pw 20)
    let length = 16;
    if (args[0] && /^\d+$/.test(args[0])) {
      const parsed = parseInt(args[0], 10);
      length = Math.max(12, Math.min(64, parsed));
    }

    const pwData = generateSuperStrongPassword(length);

    const resultText = `
╔════════════════════════════════════╗
   ✧ ✦  Ｐ Ａ Ｓ Ｓ Ｗ Ｏ Ｒ Ｄ  ✦ ✧
   « Generator Password Super Kuat »
╚════════════════════════════════════╝

🎉 *Password Super Kuat Dihasilkan!*

╭─「 🔐 ＤＥＴＡＩＬ  ＰＡＳＳＷＯＲＤ 」
│ ⭔ 🔑 *Password:*
│   \`${pwData.password}\`
│
│ ⭔ 📏 *Panjang:* ${pwData.length} Karakter
│ ⭔ 🛡️ *Keamanan:* ${pwData.strength}
│ ⭔ ⚡ *Entropi:* ${pwData.entropyBits} bit (Sangat Aman)
│ ⭔ 🔠 *Kombinasi:*
│   [A-Z] Kapital: ${pwData.hasUppercase ? "✅" : "❌"}
│   [a-z] Kecil:   ${pwData.hasLowercase ? "✅" : "❌"}
│   [0-9] Angka:   ${pwData.hasNumbers ? "✅" : "❌"}
│   [!@#] Simbol:  ${pwData.hasSymbols ? "✅" : "❌"}
╰───────────────────────────

╭─「 📋 ＳＡＬＩＮ  ＣＥＰＡＴ 」
${pwData.password}
╰───────────────────────────

💡 *Tips:*
Ketik *${config.prefix}pw 24* untuk membuat password sepanjang 24 karakter (rentang: 12 - 64 karakter).

${config.footer}
`.trim();

    return await sendSecurePasswordResponse({
      sock,
      from,
      m,
      isGroup,
      isOwner,
      sender,
      senderNumber,
      cleanSender,
      text: resultText,
      pwData
    });
  }
};
