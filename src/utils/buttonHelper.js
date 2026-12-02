const { proto, generateWAMessageFromContent, prepareWAMessageMedia } = require("@whiskeysockets/baileys");
const fs = require("fs");
const config = require("../../config");

/**
 * Helper untuk membuat tombol Quick Reply (Balas Cepat)
 */
function createQuickReply(displayText, id) {
  return {
    name: "quick_reply",
    buttonParamsJson: JSON.stringify({
      display_text: displayText,
      id: id.startsWith(config.prefix) ? id : `${config.prefix}${id}`
    })
  };
}

/**
 * Helper untuk membuat tombol URL Link Eksternal
 */
function createUrlButton(displayText, url) {
  return {
    name: "cta_url",
    buttonParamsJson: JSON.stringify({
      display_text: displayText,
      url: url,
      merchant_url: url
    })
  };
}

/**
 * Helper untuk membuat tombol Salin Teks Otomatis (Clipboard Copy)
 */
function createCopyButton(displayText, copyCode) {
  return {
    name: "cta_copy",
    buttonParamsJson: JSON.stringify({
      display_text: displayText,
      copy_code: copyCode
    })
  };
}

/**
 * Helper untuk membuat tombol Daftar Dropdown (Single Select List)
 */
function createListButton(title, sections) {
  return {
    name: "single_select",
    buttonParamsJson: JSON.stringify({
      title: title,
      sections: sections
    })
  };
}

/**
 * Mengirim pesan interaktif dengan Native Flow Buttons resmi
 * @param {Object} sock - Instance socket Baileys
 * @param {string} from - JID tujuan
 * @param {Object} options - Parameter pesan
 * @param {string} [options.title] - Header judul
 * @param {string} options.text - Isi teks pesan utama
 * @param {string} [options.footer] - Footer teks
 * @param {Array} options.buttons - Daftar tombol
 * @param {string|Buffer} [options.image] - Gambar opsional
 * @param {Object} [options.quoted] - Pesan quoted
 */
async function sendInteractiveButtons(sock, from, {
  title = "",
  text = "",
  footer = config.footer || "Claryn AI Assistant",
  buttons = [],
  image = null,
  quoted = null
}) {
  try {
    let header = {
      title: title || "",
      hasMediaAttachment: false
    };

    if (image) {
      try {
        const imageBuffer = Buffer.isBuffer(image)
          ? image
          : (typeof image === "string" && fs.existsSync(image) ? fs.readFileSync(image) : null);

        if (imageBuffer) {
          const media = await prepareWAMessageMedia(
            { image: imageBuffer },
            { upload: sock.waUploadToServer }
          );
          header = {
            title: title || "",
            hasMediaAttachment: true,
            imageMessage: media.imageMessage
          };
        }
      } catch (errMedia) {
        console.warn("⚠️ Gagal menyiapkan media gambar header tombol:", errMedia.message);
      }
    }

    const interactiveMessage = proto.Message.InteractiveMessage.create({
      header: proto.Message.InteractiveMessage.Header.create(header),
      body: proto.Message.InteractiveMessage.Body.create({ text: text || "Silakan pilih salah satu tombol di bawah ini: ✨" }),
      footer: proto.Message.InteractiveMessage.Footer.create({ text: footer }),
      nativeFlowMessage: proto.Message.InteractiveMessage.NativeFlowMessage.create({
        buttons: buttons.map(btn => ({
          name: btn.name,
          buttonParamsJson: typeof btn.buttonParamsJson === "string"
            ? btn.buttonParamsJson
            : JSON.stringify(btn.buttonParamsJson || {})
        }))
      })
    });

    const validQuoted = (quoted && quoted.message) ? quoted : undefined;

    const msg = generateWAMessageFromContent(
      from,
      {
        interactiveMessage
      },
      { quoted: validQuoted }
    );

    // CATATAN 2026-11-10: node "bot" (biz_bot) SENGAJA DIHAPUS.
    // Dulu node ini ditambahkan hanya untuk chat pribadi (bukan grup),
    // dan itu yang bikin kartu tombol di chat pribadi tampil aneh
    // (bubble merah seperti pesan sendiri, tombol menciut) sementara
    // di grup — yang dikirim tanpa node ini — kartunya tampil bersih
    // seperti kartu putih biasa. Sekarang chat pribadi dikirim persis
    // seperti grup: hanya node "biz" (interactive native_flow).
    const additionalNodes = [
      {
        tag: "biz",
        attrs: {},
        content: [
          {
            tag: "interactive",
            attrs: {
              type: "native_flow",
              v: "1"
            },
            content: [
              {
                tag: "native_flow",
                attrs: {
                  v: "9",
                  name: "mixed"
                }
              }
            ]
          }
        ]
      }
    ];

    await sock.relayMessage(from, msg.message, {
      messageId: msg.key.id,
      additionalNodes
    });

    return msg;
  } catch (error) {
    console.error("❌ Gagal mengirim sendInteractiveButtons:", error.message);
    throw error;
  }
}

module.exports = {
  sendInteractiveButtons,
  createQuickReply,
  createUrlButton,
  createCopyButton,
  createListButton
};
