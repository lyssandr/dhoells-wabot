const fs = require("fs");
const path = require("path");
const config = require("../../config");
const {
  cleanJid,
  extractNumber,
  formatPhoneNumber,
  phoneToJid,
  isGroupJid,
  isLid,
  isPrivateJid,
  resolveSenderInfo,
  resolveQuotedAndMentions
} = require("../utils/jidHelper");
const { recordActivity, recordGroupTimelineMessage } = require("../database/memoryManager");
const badgeHook = require("../utils/badgeHook");
const autoSticker = require("../utils/autoSticker");
const peekHook = require("../utils/peekHook");

// Muat semua command secara dinamis
const commands = new Map();
const commandsDir = path.join(__dirname, "../commands");

function loadCommands() {
  commands.clear();
  const files = fs.readdirSync(commandsDir).filter(file => file.endsWith(".js"));
  for (const file of files) {
    const command = require(path.join(commandsDir, file));
    if (command.name) {
      commands.set(command.name.toLowerCase(), command);
      if (Array.isArray(command.aliases)) {
        for (const alias of command.aliases) {
          commands.set(alias.toLowerCase(), command);
        }
      }
    }
  }
}

// Inisialisasi awal
loadCommands();

// Cache metadata grup untuk mempercepat respon & mencegah rate-limit WhatsApp
const groupCache = new Map();

async function getGroupMetadataSafe(sock, jid) {
  const cached = groupCache.get(jid);
  const now = Date.now();
  if (cached && (now - cached.timestamp < 3 * 60 * 1000)) {
    return cached.data;
  }

  try {
    const timeoutPromise = new Promise((_, reject) =>
      setTimeout(() => reject(new Error("Timeout groupMetadata")), 2500)
    );
    const meta = await Promise.race([sock.groupMetadata(jid), timeoutPromise]);
    groupCache.set(jid, { data: meta, timestamp: now });
    return meta;
  } catch (err) {
    if (cached) return cached.data;
    return null;
  }
}

// Helper untuk unwrap pesan terbungkus (ephemeral/viewOnce/edited/dll)
function unwrapMessage(message) {
  if (!message) return null;
  let msg = message;

  if (msg.ephemeralMessage?.message) {
    msg = msg.ephemeralMessage.message;
  }
  if (msg.viewOnceMessage?.message) {
    msg = msg.viewOnceMessage.message;
  }
  if (msg.viewOnceMessageV2?.message) {
    msg = msg.viewOnceMessageV2.message;
  }
  if (msg.documentWithCaptionMessage?.message) {
    msg = msg.documentWithCaptionMessage.message;
  }
  if (msg.editedMessage?.message?.protocolMessage?.editedMessage) {
    msg = msg.editedMessage.message.protocolMessage.editedMessage;
  }

  return msg;
}

// Helper untuk ekstraksi teks & respon tombol dari berbagai tipe pesan WhatsApp
function extractBody(msg) {
  if (!msg) return "";

  // 1. Ekstraksi respon tombol Native Flow & List Interaktif
  if (msg.interactiveResponseMessage) {
    const nativeFlow = msg.interactiveResponseMessage.nativeFlowResponseMessage;
    if (nativeFlow && nativeFlow.paramsJson) {
      try {
        const parsed = JSON.parse(nativeFlow.paramsJson);
        if (parsed.id) return parsed.id;
      } catch (e) {}
    }

    const btnResp = msg.interactiveResponseMessage.buttonResponseMessage;
    if (btnResp?.selectedButtonId) return btnResp.selectedButtonId;

    const listResp = msg.interactiveResponseMessage.listResponseMessage;
    if (listResp?.singleSelectReply?.selectedRowId) {
      return listResp.singleSelectReply.selectedRowId;
    }

    if (msg.interactiveResponseMessage.body?.text) {
      return msg.interactiveResponseMessage.body.text;
    }
  }

  // 2. Ekstraksi respon legacy button / list response
  if (msg.buttonsResponseMessage?.selectedButtonId) {
    return msg.buttonsResponseMessage.selectedButtonId;
  }
  if (msg.buttonsResponseMessage?.selectedDisplayText) {
    return msg.buttonsResponseMessage.selectedDisplayText;
  }
  if (msg.listResponseMessage?.singleSelectReply?.selectedRowId) {
    return msg.listResponseMessage.singleSelectReply.selectedRowId;
  }
  if (msg.templateButtonReplyMessage?.selectedId) {
    return msg.templateButtonReplyMessage.selectedId;
  }

  // 3. Ekstraksi teks percakapan biasa dan caption media
  const text =
    msg.conversation ||
    msg.extendedTextMessage?.text ||
    msg.imageMessage?.caption ||
    msg.videoMessage?.caption ||
    msg.documentMessage?.caption ||
    "";

  if (text) return text;

  // 4. Deteksi media tanpa caption
  if (msg.imageMessage) return "[MEDIA_IMAGE]";
  if (msg.documentMessage) return "[MEDIA_DOCUMENT]";

  return "";
}

async function handleMessage(sock, m, startTime) {
  try {
    if (!m.message) return;

    // Abaikan pesan status WhatsApp broadcast / stories
    if (m.key && m.key.remoteJid === "status@broadcast") return;

    const from = m.key.remoteJid;
    const isGroup = isGroupJid(from);

    // Unwrap pesan jika berada di dalam pesan sementara (ephemeral) / view once
    const realMsg = unwrapMessage(m.message);
    if (!realMsg) return;

    const isButtonResponse = Boolean(
      realMsg.interactiveResponseMessage ||
      realMsg.buttonsResponseMessage ||
      realMsg.listResponseMessage ||
      realMsg.templateButtonReplyMessage
    );

    const body = extractBody(realMsg);
    if (!body || typeof body !== "string") return;
    const trimmedBody = body.trim();

    // Jika pesan dari bot sendiri (fromMe):
    // Tetap izinkan jika berawalan prefix (agar user bisa ngetes command dari nomor bot di grup/PC),
    // tapi abaikan jika teks biasa agar tidak looping pada responsenya sendiri.
    const isPrefixed =
      trimmedBody === config.prefix || trimmedBody.startsWith(config.prefix);

    if (m.key && m.key.fromMe && !isPrefixed) {
      return;
    }

    // Ambil konteks grup secara aman & cepat (dengan cache)
    let groupMetadata = null;
    let groupName = isGroup ? "Grup WhatsApp" : "";
    let groupAdmins = [];
    let isBotAdmin = false;
    let isAdmin = false;

    if (isGroup) {
      groupMetadata = await getGroupMetadataSafe(sock, from);
      if (groupMetadata) {
        groupName = groupMetadata.subject || "Grup WhatsApp";
        const participants = groupMetadata.participants || [];
        groupAdmins = participants
          .filter(p => p.admin === "admin" || p.admin === "superadmin")
          .map(p => cleanJid(p.id));
        const botJid = sock.user?.id
          ? cleanJid(sock.user.id.split(":")[0] + "@s.whatsapp.net")
          : "";
        isBotAdmin = groupAdmins.includes(botJid);
      }
    }

    // Resolusi lengkap identitas sender, mode obrolan, LID, nomor telepon, dan status Owner
    const senderInfo = resolveSenderInfo({ m, from, groupMetadata, sock });
    const { mentions, quoted } = resolveQuotedAndMentions(m, groupMetadata);

    // Lacak aktivitas untuk status idle Dream Memory & catat linimasa obrolan grup (Combo Context)
    recordActivity();
    if (isGroup && trimmedBody) {
      recordGroupTimelineMessage(from, {
        senderNumber: senderInfo.resolvedNumber || senderInfo.rawNumber,
        senderName: senderInfo.senderName,
        text: trimmedBody,
        timestamp: Date.now(),
        quotedSender: quoted?.senderNumber || null,
        mentions: mentions || []
      });
    }

    isAdmin =
      Boolean(senderInfo.isOwner) ||
      groupAdmins.includes(senderInfo.resolvedSenderJid) ||
      groupAdmins.includes(senderInfo.cleanSender) ||
      (senderInfo.senderLid && groupAdmins.includes(senderInfo.senderLid)) ||
      (senderInfo.rawSender && groupAdmins.includes(cleanJid(senderInfo.rawSender)));

    const contextPayload = {
      sock,
      from,
      m,
      isGroup: senderInfo.isGroup,
      isPrivate: senderInfo.isPrivate,
      chatType: senderInfo.chatType,
      sender: senderInfo.resolvedSenderJid,
      rawSender: senderInfo.rawSender,
      cleanSender: senderInfo.cleanSender,
      senderNumber: senderInfo.resolvedNumber || senderInfo.rawNumber,
      senderName: senderInfo.senderName,
      senderLid: senderInfo.senderLid,
      isLid: senderInfo.isLid,
      isOwner: senderInfo.isOwner,
      isFromMe: senderInfo.isFromMe,
      groupMetadata,
      groupName,
      groupAdmins,
      isBotAdmin,
      isAdmin,
      mentions,
      quoted,
      startTime
    };

    // Hook pasif (mis. Badge Realtime): jalan di tiap pesan masuk, tidak
    // menghentikan pemrosesan pesan; gagal diam-diam supaya tidak merusak alur.
    try {
      await badgeHook.passive({ sock, msg: m, from, body: trimmedBody, prefix: config.prefix });
    } catch (e) {
      console.log("[HOOK] badge:", e.message);
    }

    // Hook pasif (Auto-Stiker): ubah foto/video jadi stiker otomatis di chat
    // yang diaktifkan owner via .autostiker on; gagal diam-diam.
    try {
      await autoSticker.passive({ sock, msg: m, from, body: trimmedBody, prefix: config.prefix });
    } catch (e) {
      console.log("[HOOK] autostiker:", e.message);
    }

    // Hook pasif (Anti View-Once / Peek): simpan media sekali-lihat yang
    // masuk ke cache (24 jam) + auto-forward ke DM owner kalau diaktifkan
    // via .peek auto on; gagal diam-diam.
    try {
      await peekHook.passive({ sock, msg: m, from, body: trimmedBody, prefix: config.prefix });
    } catch (e) {
      console.log("[HOOK] peek:", e.message);
    }

    // Khusus jika user mengetik "." (titik) atau kata pembuka menu tanpa titik ("menu", "help", "start", "bantuan", "mulai")
    // 1. Khusus jika user mengetik "." (titik) atau kata pembuka menu ("menu", "help", "start", "bantuan", "mulai")
    const lowerBody = trimmedBody.toLowerCase();
    const isMenuKeyword =
      trimmedBody === config.prefix ||
      lowerBody === "menu" ||
      lowerBody === "help" ||
      lowerBody === "start" ||
      lowerBody === "bantuan" ||
      lowerBody === "mulai";

    if (isMenuKeyword) {
      console.log(`[MENU TRIGGER: ${trimmedBody}] Dari: ${senderInfo.senderName} (${senderInfo.resolvedNumber}) | Obrolan: ${senderInfo.chatType} (${isGroup ? groupName : "PC"})`);
      const menuCmd = commands.get("menu");
      if (menuCmd) {
        return await menuCmd.execute({
          ...contextPayload,
          args: [],
          text: ""
        });
      }
    }

    // 2. Parse perintah baik yang berawalan prefix titik (.) maupun dari respon tombol (button click)
    const hasPrefix = trimmedBody.startsWith(config.prefix);
    const bodyWithoutPrefix = hasPrefix ? trimmedBody.slice(config.prefix.length).trim() : trimmedBody;
    const splitArgs = bodyWithoutPrefix.split(/\s+/);
    const candidateCmd = (splitArgs[0] || "").toLowerCase();
    const matchedCommand = commands.get(candidateCmd);

    // Perintah hanya dieksekusi jika berawalan prefix RESMI ATAU berasal dari klik tombol interaktif (native button/list)
    // Hal ini mencegah percakapan santai di grup/PC yang berawalan kata "link", "lagu", "grup", dll membajak obrolan
    if (hasPrefix || isButtonResponse) {
      if (matchedCommand) {
        const fullArgs = splitArgs.slice(1);
        const text = fullArgs.join(" ");

        m.commandUsed = candidateCmd;
        console.log(`[CMD: ${candidateCmd}] Dari: ${senderInfo.senderName} (${senderInfo.resolvedNumber}) | Obrolan: ${senderInfo.chatType} (${isGroup ? groupName : "PC"}) | Trigger: ${hasPrefix ? "PREFIX" : "BUTTON"}`);

        return await matchedCommand.execute({
          ...contextPayload,
          args: fullArgs,
          text
        });
      }
    }

    // 3. Obrolan biasa di grup: TIDAK ada lagi auto-respon AI tanpa prefix.
    // (2026-11-18, perintah owner) Dulu, kata "claryn", @mention bot, atau
    // reply pesan bot di grup langsung memanggil AI. Sekarang manggil Claryn
    // di grup WAJIB pakai prefix '.', mis. .claryn <teks>.
    // (2026-11-30, perintah owner) PC ikut aturan yang sama: direct tanpa
    // titik hanya dibalas kalau dari owner; non-owner wajib pakai prefix.

    // Skenario 1: Chat Pribadi (PC) -> Respon otomatis via Claryn AI (Persona Asisten)
    // (2026-11-30, perintah owner) PC WAJIB pakai prefix '.' seperti grup.
    // Direct tanpa titik hanya untuk owner; non-owner (termasuk bot store)
    // yang chat langsung di PC TIDAK dibalas. Manggil Claryn di PC tetap
    // bisa via .claryn <teks> (command prefix, dieksekusi di atas).
    if (senderInfo.isPrivate && senderInfo.isOwner && trimmedBody.length > 0) {
      let pcPrompt = trimmedBody;
      if (pcPrompt === "[MEDIA_IMAGE]") {
        pcPrompt = "Tolong lihat, analisis, dan jelaskan isi gambar/foto ini ya Claryn! ✨";
      } else if (pcPrompt === "[MEDIA_DOCUMENT]") {
        pcPrompt = "Tolong baca, analisis, dan jelaskan isi file dokumen/program ini ya Claryn! ✨";
      }

      console.log(`[AI CHAT PC] Dari: ${senderInfo.senderName} (${senderInfo.resolvedNumber}) | Pesan: "${pcPrompt}"`);
      const clarynCmd = commands.get("claryn") || commands.get("ai");
      if (clarynCmd) {
        return await clarynCmd.execute({
          ...contextPayload,
          args: pcPrompt.split(/\s+/),
          text: pcPrompt
        });
      }
    }

    return;

  } catch (error) {
    console.error("❌ Error handling message:", error);
    try {
      const from = m.key.remoteJid;
      await sock.sendMessage(from, {
        text: `⚠️ *Terjadi Kesalahan!*\n\nDetail: ${error.message || "Unknown error"}\nSilakan coba lagi nanti.`
      }, { quoted: m });
    } catch (e) {
      console.error("Gagal mengirim error response:", e);
    }
  }
}

module.exports = {
  handleMessage,
  loadCommands,
  commands
};
