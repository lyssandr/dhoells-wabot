const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  fetchLatestWaWebVersion,
  makeCacheableSignalKeyStore,
  Browsers
} = require("@whiskeysockets/baileys");
const pino = require("pino");
const fs = require("fs");
const path = require("path");
const readline = require("readline");
const config = require("./config");
const { handleMessage } = require("./src/handlers/messageHandler");
const { getFormattedTime } = require("./src/utils/timeHelper");
const { nextReconnectDelay } = require("./src/utils/reconnect");
const { startNotificationService } = require("./src/services/notificationService");
const { startDreamService } = require("./src/services/dreamService");
const { startImageService } = require("./src/services/imageService");
const { startVoiceService } = require("./src/services/voiceService");
const { startChatService } = require("./src/services/chatService");

const startTime = Date.now();
const logger = pino({ level: "fatal" });

// Reconnect: hitung percobaan + timer yang sedang menunggu, supaya
// reconnect yang bertubi-tubi tidak menumpuk socket dan interval.
// reconnectAttempts di-reset tiap koneksi berhasil (connection open).
let reconnectAttempts = 0;
let reconnectTimer = null;

// PROBE SOUND STICKER (25 Nov 2026, sementara): rekam struktur pesan stiker masuk
// untuk membedah format stiker bersuara WhatsApp. HAPUS setelah format ketemu.
// Menulis ke logs/sound-sticker-capture.jsonl, maks 5 MB, tidak pernah throw.
const SOUND_PROBE_FILE = path.join(__dirname, "logs", "sound-sticker-capture.jsonl");
const SOUND_PROBE_MAX_BYTES = 5 * 1024 * 1024;
const SOUND_PROBE_KNOWN_KEYS = new Set([
  "conversation", "extendedTextMessage", "imageMessage", "videoMessage",
  "audioMessage", "documentMessage", "stickerMessage", "contactMessage",
  "locationMessage", "liveLocationMessage", "contactsArrayMessage",
  "pollCreationMessage", "pollUpdateMessage", "reactionMessage",
  "templateMessage", "buttonsMessage", "buttonsResponseMessage",
  "templateButtonReplyMessage", "listMessage", "listResponseMessage",
  "interactiveMessage", "interactiveResponseMessage", "eventMessage",
  "stickerPackMessage", "albumMessage", "viewOnceMessage", "viewOnceMessageV2",
  "ephemeralMessage", "documentWithCaptionMessage", "editedMessage",
  "protocolMessage", "senderKeyDistributionMessage", "messageContextInfo",
  "groupInviteMessage", "productMessage", "orderMessage", "paymentMessage",
  "call", "chat", "messageHistoryBundle", "messageHistoryNotice",
  "pollResultSnapshotMessage", "newsletterAdminInviteMessage",
  "requestPhoneNumberMessage", "commentMessage", "secretMessage",
  "statusMessage", "futureProofMessage", "statusMentionMessage"
]);
function soundProbeSanitize(v, depth) {
  if (Buffer.isBuffer(v)) return { __buffer: true, len: v.length, head: v.subarray(0, 16).toString("hex") };
  if (v instanceof Uint8Array) return { __u8: true, len: v.length };
  if (typeof v === "string") return v.length > 300 ? v.slice(0, 300) + "...<potong " + v.length + ">" : v;
  if (v && typeof v === "object") {
    if (depth > 6) return "[dalam]";
    if (Array.isArray(v)) return v.slice(0, 20).map((x) => soundProbeSanitize(x, depth + 1));
    const out = {};
    for (const [k, val] of Object.entries(v)) out[k] = soundProbeSanitize(val, depth + 1);
    return out;
  }
  return v;
}
function soundProbeLog(msg) {
  try {
    const m = (msg && msg.message) || {};
    const keys = Object.keys(m);
    const inner = m.ephemeralMessage?.message || m.viewOnceMessage?.message || m.viewOnceMessageV2?.message || m.documentWithCaptionMessage?.message || m;
    const hasSticker = !!inner.stickerMessage;
    const unknownKeys = keys.filter((k) => !SOUND_PROBE_KNOWN_KEYS.has(k));
    if (!hasSticker && keys.length > 0 && unknownKeys.length === 0) return;
    if (fs.existsSync(SOUND_PROBE_FILE) && fs.statSync(SOUND_PROBE_FILE).size > SOUND_PROBE_MAX_BYTES) return;
    const rec = {
      ts: new Date().toISOString(),
      from: msg.key?.remoteJid,
      sender: msg.key?.participant || msg.key?.remoteJid,
      id: msg.key?.id,
      topKeys: keys,
      unknownKeys,
      hasSticker,
      message: soundProbeSanitize(m, 0)
    };
    fs.appendFileSync(SOUND_PROBE_FILE, JSON.stringify(rec) + "\n");
  } catch (_) { /* probe tidak boleh mengganggu bot */ }
}

function formatPhoneNumber(num) {
  let cleaned = String(num).replace(/[^0-9]/g, "");
  if (cleaned.startsWith("0")) {
    cleaned = "62" + cleaned.slice(1);
  }
  return cleaned;
}

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout
});

const question = (query) => new Promise((resolve) => rl.question(query, resolve));

function showBanner() {
  console.clear();
  console.log(`
  ╔═══════════════════════════════════════════════════════╗
  ║            🌸 CLARYN AI VIRTUAL ASSISTANT 🌸         ║
  ║             Overpowered & Ultra Fast Core             ║
  ╚═══════════════════════════════════════════════════════╝
  • Nama Bot    : ${config.botName}
  • Nomor Target: ${config.botNumber}
  • Prefix Aktif: [ ${config.prefix} ]
  • Fitur Awal  : [ ${config.prefix}menu ], [ ${config.prefix}jadwal ], [ ${config.prefix}ping ]
  • Mode Auth   : PAIRING CODE
  ─────────────────────────────────────────────────────────
  `);
}

async function startBot() {
  const sessionPath = path.join(__dirname, config.sessionName);
  const { state, saveCreds } = await useMultiFileAuthState(sessionPath);
  const waWeb = await fetchLatestWaWebVersion().catch(() => null);
  const versionInfo = (waWeb && waWeb.isLatest && !waWeb.error)
    ? waWeb
    : await fetchLatestBaileysVersion();
  const { version, isLatest } = versionInfo;
  console.log('Versi WA Web dipakai:', version.join('.'));

  const sock = makeWASocket({
    version,
    logger,
    printQRInTerminal: false,
    auth: {
      creds: state.creds,
      keys: makeCacheableSignalKeyStore(state.keys, logger)
    },
    browser: Browsers.ubuntu("Chrome"),
    generateHighQualityLinkPreview: true,
    syncFullHistory: false
  });

  // Handle pairing code jika belum terdaftar
  if (!sock.authState.creds.registered) {
    let phoneNumber = config.botNumber;

    if (!phoneNumber) {
      console.log("Masukkan nomor WhatsApp bot (contoh: 0895322998302):");
      const input = await question("> ");
      phoneNumber = formatPhoneNumber(input);
    } else {
      phoneNumber = formatPhoneNumber(phoneNumber);
    }

    console.log(`\n⏳ Sedang merequest Pairing Code untuk nomor: +${phoneNumber} ...`);

    setTimeout(async () => {
      try {
        const code = await sock.requestPairingCode(phoneNumber);
        const formattedCode = code.match(/.{1,4}/g)?.join("-") || code;

        console.log(`
  ╔═══════════════════════════════════════════════════════╗
  ║                  🔑 WA PAIRING CODE                   ║
  ╠═══════════════════════════════════════════════════════╣
  ║                                                       ║
  ║            KODE:  >>>   ${formattedCode}   <<<             ║
  ║                                                       ║
  ╚═══════════════════════════════════════════════════════╝
  👉 CARA PAIRING:
  1. Buka WhatsApp di HP Anda
  2. Buka Pengaturan > Perangkat Tertaut (Linked Devices)
  3. Pilih 'Tautkan Perangkat' (Link a Device)
  4. Pilih 'Tautkan dengan nomor telepon saja' (Link with phone number instead)
  5. Masukkan kode 8 digit di atas: ${formattedCode}
  ─────────────────────────────────────────────────────────
        `);
      } catch (err) {
        console.error("❌ Gagal mendapatkan pairing code:", err);
      }
    }, 3000);
  }

  // Handle pembaruan kredensial
  sock.ev.on("creds.update", saveCreds);

  // Handle koneksi status
  sock.ev.on("connection.update", async (update) => {
    const { connection, lastDisconnect, qr } = update;

    if (connection === "close") {
      const shouldReconnect =
        lastDisconnect?.error?.output?.statusCode !== DisconnectReason.loggedOut;
      const reasonCode = lastDisconnect?.error?.output?.statusCode;
      console.log(`\n⚠️ Koneksi terputus (Status: ${reasonCode}). Mencoba menghubungkan kembali: ${shouldReconnect}`);

      if (shouldReconnect) {
        if (reconnectTimer) return;
        reconnectAttempts += 1;
        const delay = nextReconnectDelay(reconnectAttempts);
        console.log(`Mencoba menghubungkan kembali dalam ${delay / 1000} detik (percobaan ${reconnectAttempts})`);
        reconnectTimer = setTimeout(() => {
          reconnectTimer = null;
          startBot();
        }, delay);
      } else {
        console.log("❌ Sesi telah logout atau kedaluwarsa. Menghapus folder session dan silakan restart...");
        if (fs.existsSync(sessionPath)) {
          fs.rmSync(sessionPath, { recursive: true, force: true });
        }
        process.exit(1);
      }
    } else if (connection === "open") {
      reconnectAttempts = 0;
      const timeInfo = getFormattedTime();
      console.log(`
  ╔═══════════════════════════════════════════════════════╗
  ║             ✅ BOT BERHASIL TERHUBUNG!                ║
  ╚═══════════════════════════════════════════════════════╝
  • Status      : ONLINE & READY 🟢
  • User ID     : ${sock.user?.id || "Tersambung"}
  • Waktu Aktif : ${timeInfo.hari}, ${timeInfo.tanggal} (${timeInfo.jam} WIB)
  • Coba Ketik  : "." atau ".menu" atau ".jadwal" di WhatsApp
  ─────────────────────────────────────────────────────────
      `);

      // Jalankan auto notification service & autonomous dream memory service
      startNotificationService(sock);
      startDreamService(sock);
      startImageService(sock);
      startVoiceService(sock);
      startChatService(sock);
    }
  });

  // Handle pesan masuk
  sock.ev.on("messages.upsert", async (chatUpdate) => {
    try {
      if (chatUpdate.type !== "notify") return;
      for (const msg of chatUpdate.messages) {
        soundProbeLog(msg);
        await handleMessage(sock, msg, startTime);
      }
    } catch (err) {
      console.error("❌ Terjadi kesalahan pada messages.upsert:", err);
    }
  });

  return sock;
}

// Jalankan bot
showBanner();
startBot().catch((err) => {
  console.error("❌ Gagal memulai bot:", err);
});
