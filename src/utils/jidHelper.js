const fs = require("fs");
const path = require("path");
const config = require("../../config");
const { OWNER_NUMBER, OWNER_LID, isOwnerIdentity } = require("./ownerGate");

/**
 * Mendapatkan nomor HP asli dari WhatsApp LID (@lid) melalui reverse mapping sesi Baileys
 */
function getPhoneNumberFromLid(lid) {
  if (!lid) return null;
  const clean = String(lid).replace(/[^0-9]/g, "");
  const knownOwnerLid = OWNER_LID;
  if (clean === knownOwnerLid) {
    return formatPhoneNumber(OWNER_NUMBER);
  }

  const sessionPath = path.join(__dirname, "../../", config.sessionName || "session");
  const reverseFile = path.join(sessionPath, `lid-mapping-${clean}_reverse.json`);
  if (fs.existsSync(reverseFile)) {
    try {
      const phone = JSON.parse(fs.readFileSync(reverseFile, "utf-8"));
      if (phone) return formatPhoneNumber(phone);
    } catch {}
  }
  return null;
}

/**
 * Memeriksa apakah string angka kemungkinan adalah LID (14-16 digit dan bukan awalan 62/08)
 */
function isLikelyLidNumber(num) {
  const clean = String(num || "").replace(/[^0-9]/g, "");
  if (clean.length >= 14 && !clean.startsWith("62") && !clean.startsWith("08")) {
    return true;
  }
  return false;
}

/**
 * Membersihkan JID dari suffix multi-device seperti :1, :2, dsb.
 * Contoh: 6285975216127:2@s.whatsapp.net -> 6285975216127@s.whatsapp.net
 * Contoh: 143362233520260:1@lid -> 143362233520260@lid
 */
function cleanJid(jid) {
  if (!jid || typeof jid !== "string") return "";
  const parts = jid.split("@");
  if (parts.length < 2) return jid.split(":")[0];
  const user = parts[0].split(":")[0];
  return `${user}@${parts[1]}`;
}

/**
 * Mengambil hanya angka dari JID / nomor telepon
 */
function extractNumber(jid) {
  if (!jid || typeof jid !== "string") return "";
  const user = jid.split("@")[0].split(":")[0];
  return user.replace(/[^0-9]/g, "");
}

/**
 * Format nomor telepon standar Indonesia (08xx -> 628xx)
 */
function formatPhoneNumber(num) {
  let cleaned = String(num || "").replace(/[^0-9]/g, "");
  if (cleaned.startsWith("0")) {
    cleaned = "62" + cleaned.slice(1);
  }
  return cleaned;
}

/**
 * Mengubah nomor telepon biasa menjadi JID WhatsApp resmi (@s.whatsapp.net)
 * Jika input adalah LID, coba reverse ke nomor telepon asli terlebih dahulu
 */
function phoneToJid(num) {
  if (!num) return "";
  const cleaned = String(num).replace(/[^0-9]/g, "");
  if (isLikelyLidNumber(cleaned)) {
    const revPhone = getPhoneNumberFromLid(cleaned);
    if (revPhone) return `${revPhone}@s.whatsapp.net`;
    return `${cleaned}@lid`;
  }
  const formatted = formatPhoneNumber(cleaned);
  return formatted ? `${formatted}@s.whatsapp.net` : "";
}

/**
 * Memeriksa apakah JID merupakan grup WhatsApp (@g.us)
 */
function isGroupJid(jid) {
  if (!jid || typeof jid !== "string") return false;
  return jid.endsWith("@g.us");
}

/**
 * Memeriksa apakah JID merupakan WhatsApp LID (@lid)
 */
function isLid(jid) {
  if (!jid || typeof jid !== "string") return false;
  return jid.endsWith("@lid");
}

/**
 * Memeriksa apakah obrolan adalah chat pribadi / PC
 */
function isPrivateJid(jid) {
  if (!jid || typeof jid !== "string") return false;
  return jid.endsWith("@s.whatsapp.net") || isLid(jid);
}

/**
 * Resolusi komprehensif identitas pengirim, mode obrolan, LID, dan hak akses Owner
 */
function resolveSenderInfo({ m, from, groupMetadata, sock }) {
  const isGroup = isGroupJid(from);
  const isPrivate = !isGroup && (from.endsWith("@s.whatsapp.net") || isLid(from));
  const chatJid = cleanJid(from);

  // Raw sender JID dari pesan WhatsApp
  let rawSender = isGroup
    ? (m.key?.participant || m.participant || from)
    : from;

  // Pastikan string
  rawSender = String(rawSender || "");

  const cleanSender = cleanJid(rawSender);
  const rawNumber = extractNumber(rawSender);
  const senderIsLid = isLid(rawSender) || isLid(cleanSender) || isLikelyLidNumber(rawNumber);

  // Identitas owner: SATU-SATUNYA sumber kebenaran adalah ownerGate.
  // Owner = nomor Musa (6285975216127) atau LID-nya. Titik.
  const primaryOwnerNum = OWNER_NUMBER;
  const knownOwnerLid = OWNER_LID;

  let resolvedSenderJid = cleanSender;
  let resolvedNumber = rawNumber;
  let detectedLid = senderIsLid ? cleanSender : null;

  // Cek apakah LID pengirim bisa di-reverse dari session Baileys
  if (senderIsLid) {
    const revPhone = getPhoneNumberFromLid(rawNumber || cleanSender);
    if (revPhone) {
      resolvedNumber = revPhone;
      resolvedSenderJid = `${revPhone}@s.whatsapp.net`;
    }
  }

  // 1. Jika pengirim adalah LID owner yang sudah dikenal
  if (rawNumber === knownOwnerLid || cleanSender.startsWith(knownOwnerLid)) {
    resolvedNumber = primaryOwnerNum;
    resolvedSenderJid = `${primaryOwnerNum}@s.whatsapp.net`;
    detectedLid = `${knownOwnerLid}@lid`;
  }

  // 2. Jika di grup dan pengirim berupa LID, cari nomor HP aslinya dari peserta grup
  if (isGroup && groupMetadata && Array.isArray(groupMetadata.participants)) {
    const match = groupMetadata.participants.find(p => {
      const pIdClean = cleanJid(p.id);
      const pLidClean = p.lid ? cleanJid(p.lid) : "";
      return (
        p.id === rawSender ||
        pIdClean === cleanSender ||
        (p.lid && (p.lid === rawSender || pLidClean === cleanSender)) ||
        (senderIsLid && pLidClean && pLidClean === cleanSender)
      );
    });

    if (match) {
      // HANYA ambil match.id jika berformat nomor HP resmi (@s.whatsapp.net)
      if (match.id && match.id.endsWith("@s.whatsapp.net")) {
        resolvedSenderJid = cleanJid(match.id);
        resolvedNumber = extractNumber(match.id);
      } else if (match.lid) {
        detectedLid = cleanJid(match.lid);
        const revPhone = getPhoneNumberFromLid(match.lid);
        if (revPhone) {
          resolvedNumber = revPhone;
          resolvedSenderJid = `${revPhone}@s.whatsapp.net`;
        }
      }
    }
  }

  // Normalisasi nomor telepon pengirim jika lokal (contoh 08xx -> 628xx)
  if (resolvedNumber && resolvedNumber.startsWith("0")) {
    resolvedNumber = formatPhoneNumber(resolvedNumber);
  }

  // 3. Verifikasi Keaslian Owner — ABSOLUT via ownerGate.
  // Pesan fromMe (dikirim dari akun bot sendiri) TIDAK PERNAH dianggap owner:
  // identitasnya dikunci ke nomor bot agar tidak "meminjam" identitas lawan
  // chat (di PC, `from` adalah JID lawan chat — tanpa kunci ini, pesan fromMe
  // di PC owner akan lolos sebagai owner).
  const isFromMe = Boolean(m.key && m.key.fromMe);
  if (isFromMe) {
    const botNum = formatPhoneNumber(config.botNumber || "62895322998302");
    resolvedNumber = botNum;
    resolvedSenderJid = `${botNum}@s.whatsapp.net`;
  }
  const isOwner = isOwnerIdentity({
    resolvedNumber,
    rawNumber: isFromMe ? resolvedNumber : rawNumber,
    senderLid: isFromMe ? null : detectedLid
  });

  // KUNCI PENTING: Jika terkonfirmasi OWNER, SELALU kunci nomor dan JID ke nomor telepon asli Owner
  // agar pesan pribadi (PC) tidak dikirim ke format LID yang tidak valid!
  if (isOwner) {
    resolvedNumber = primaryOwnerNum;
    resolvedSenderJid = `${primaryOwnerNum}@s.whatsapp.net`;
  }

  return {
    isGroup,
    isPrivate,
    chatJid,
    rawSender,
    cleanSender,
    rawNumber,
    resolvedSenderJid,
    resolvedNumber,
    senderLid: detectedLid,
    isLid: senderIsLid,
    isOwner,
    isFromMe,
    senderName: m.pushName || "Pengguna",
    chatType: isGroup ? "GROUP" : (isPrivate ? "PRIVATE" : "OTHER")
  };
}

/**
 * Ekstraksi contextInfo untuk pesan yang di-quote dan mention
 */
function resolveQuotedAndMentions(m, groupMetadata) {
  let contextInfo = null;
  const msg = m.message;

  if (msg) {
    const unwrap =
      msg.ephemeralMessage?.message ||
      msg.viewOnceMessage?.message ||
      msg.viewOnceMessageV2?.message ||
      msg;

    contextInfo =
      unwrap.extendedTextMessage?.contextInfo ||
      unwrap.imageMessage?.contextInfo ||
      unwrap.videoMessage?.contextInfo ||
      unwrap.documentMessage?.contextInfo ||
      unwrap.buttonsResponseMessage?.contextInfo ||
      unwrap.templateButtonReplyMessage?.contextInfo ||
      null;
  }

  const mentions = Array.isArray(contextInfo?.mentionedJid)
    ? contextInfo.mentionedJid.map(cleanJid)
    : [];

  let quoted = null;
  if (contextInfo && contextInfo.quotedMessage) {
    const rawQuotedSender = contextInfo.participant || "";
    const cleanQuotedSender = cleanJid(rawQuotedSender);
    const quotedNum = extractNumber(rawQuotedSender);

    let resolvedQuotedSender = cleanQuotedSender;
    let resolvedQuotedNum = quotedNum;

    // Resolusi LID pada pesan yang di-quote jika ada dalam metadata grup
    if (groupMetadata && Array.isArray(groupMetadata.participants)) {
      const match = groupMetadata.participants.find(p => {
        const pId = cleanJid(p.id);
        const pLid = p.lid ? cleanJid(p.lid) : "";
        return (
          p.id === rawQuotedSender ||
          pId === cleanQuotedSender ||
          (p.lid && (p.lid === rawQuotedSender || pLid === cleanQuotedSender))
        );
      });
      if (match && match.id) {
        resolvedQuotedSender = cleanJid(match.id);
        resolvedQuotedNum = extractNumber(match.id);
      }
    }

    quoted = {
      isQuoted: true,
      rawSender: rawQuotedSender,
      sender: resolvedQuotedSender,
      senderNumber: resolvedQuotedNum,
      message: contextInfo.quotedMessage,
      stanzaId: contextInfo.stanzaId
    };
  }

  return {
    mentions,
    quoted
  };
}

/**
 * Membersihkan dan mendeduplikasi daftar peserta grup untuk pengiriman direct message
 */
function cleanGroupParticipants(participants, botJid) {
  if (!Array.isArray(participants)) return [];
  const cleanBot = cleanJid(botJid);
  const botNumber = extractNumber(botJid);
  const targetMap = new Map();

  for (const p of participants) {
    const rawId = p.id || p.jid;
    if (!rawId) continue;
    const cleaned = cleanJid(rawId);
    const num = extractNumber(rawId);

    // Jangan kirim ke bot itu sendiri
    if (cleaned === cleanBot) continue;
    if (botNumber && num === botNumber) continue;
    if (num === "62895322998302" || num === "0895322998302") continue;

    // Pastikan berformat @s.whatsapp.net jika nomor telepon
    let targetJid = cleaned;
    if (!targetJid.includes("@")) {
      targetJid = `${targetJid}@s.whatsapp.net`;
    } else if (targetJid.endsWith("@lid") && p.id && p.id.endsWith("@s.whatsapp.net")) {
      targetJid = cleanJid(p.id);
    }

    targetMap.set(targetJid, targetJid);
  }

  return Array.from(targetMap.values());
}

module.exports = {
  cleanJid,
  extractNumber,
  formatPhoneNumber,
  phoneToJid,
  isGroupJid,
  isLid,
  isLikelyLidNumber,
  getPhoneNumberFromLid,
  isPrivateJid,
  resolveSenderInfo,
  resolveQuotedAndMentions,
  cleanGroupParticipants
};
