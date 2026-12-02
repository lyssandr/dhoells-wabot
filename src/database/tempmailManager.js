const fs = require("fs");
const path = require("path");

const DATA_FILE = path.join(__dirname, "tempmailData.json");

/**
 * Muat data tempmail dari file JSON secara aman
 */
function loadData() {
  if (!fs.existsSync(DATA_FILE)) {
    saveData({});
    return {};
  }
  try {
    const raw = fs.readFileSync(DATA_FILE, "utf-8");
    return JSON.parse(raw);
  } catch (err) {
    console.error("Gagal membaca tempmailData.json, fallback objek kosong:", err.message);
    return {};
  }
}

/**
 * Simpan data tempmail ke file JSON
 */
function saveData(data) {
  try {
    fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2), "utf-8");
  } catch (err) {
    console.error("Gagal menulis ke tempmailData.json:", err.message);
  }
}

const config = require("../../config");
const { getPhoneNumberFromLid, cleanJid } = require("../utils/jidHelper");

/**
 * Normalisasi user ID (nomor HP / JID)
 * Memastikan LID terpetakan ke nomor HP resmi pengguna/owner
 */
function normalizeUserId(id) {
  if (!id) return "";
  const cleaned = String(id).replace(/[^0-9]/g, "");
  const knownOwnerLid = String(config.ownerLid || "143362233520260").replace(/[^0-9]/g, "");
  const ownerNum = String(config.ownerNumber || "6285975216127").replace(/[^0-9]/g, "");

  if (cleaned === knownOwnerLid || cleanJid(String(id)).startsWith(knownOwnerLid)) {
    return ownerNum;
  }
  const rev = getPhoneNumberFromLid(cleaned);
  if (rev) return rev;

  return cleaned || String(id).trim();
}

/**
 * Ambil data tempmail aktif milik user
 */
function getUserTempmail(userId) {
  const normId = normalizeUserId(userId);
  if (!normId) return null;
  const data = loadData();
  return data[normId] || null;
}

/**
 * Simpan data tempmail baru untuk user
 */
function saveUserTempmail(userId, mailData) {
  const normId = normalizeUserId(userId);
  if (!normId || !mailData) return null;

  const data = loadData();
  data[normId] = {
    address: mailData.address,
    password: mailData.password || null,
    accessToken: mailData.accessToken,
    expiresAt: mailData.expiresAt,
    inboxUrl: mailData.inboxUrl,
    createdAt: mailData.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    cachedMessages: []
  };

  saveData(data);
  return data[normId];
}

/**
 * Perbarui daftar pesan ter-cache milik user untuk memudahkan pemilihan via nomor indeks
 */
function updateCachedMessages(userId, messages = []) {
  const normId = normalizeUserId(userId);
  if (!normId) return null;

  const data = loadData();
  if (!data[normId]) return null;

  // Berikan nomor urut 1, 2, 3... pada pesan
  const formattedMessages = messages.map((m, index) => ({
    index: index + 1,
    id: m.id || m.messageId || m._id || String(index + 1),
    from: m.from || m.sender || "Tidak Diketahui",
    subject: m.subject || "(Tanpa Subjek)",
    createdAt: m.createdAt || m.date || m.receivedAt || m.time || null,
    snippet: m.preview || m.snippet || m.intro || ""
  }));

  data[normId].cachedMessages = formattedMessages;
  data[normId].lastCheckedAt = new Date().toISOString();
  saveData(data);
  return formattedMessages;
}

/**
 * Cari pesan berdasarkan nomor urut (contoh: "1") atau ID pesan (contoh: "msg_xxx")
 */
function getCachedMessage(userId, identifier) {
  const normId = normalizeUserId(userId);
  if (!normId || !identifier) return null;

  const data = loadData();
  const userRecord = data[normId];
  if (!userRecord || !Array.isArray(userRecord.cachedMessages)) return null;

  const trimmed = String(identifier).trim();
  const numericIndex = parseInt(trimmed, 10);

  // Jika input berupa angka urutan (misal: 1, 2, 3)
  if (!isNaN(numericIndex) && numericIndex > 0) {
    const matched = userRecord.cachedMessages.find(m => m.index === numericIndex);
    if (matched) return matched;
  }

  // Jika input berupa ID string
  const matchedById = userRecord.cachedMessages.find(
    m => String(m.id).toLowerCase() === trimmed.toLowerCase()
  );
  if (matchedById) return matchedById;

  return null;
}

/**
 * Hapus sesi tempmail user
 */
function deleteUserTempmail(userId) {
  const normId = normalizeUserId(userId);
  if (!normId) return false;

  const data = loadData();
  if (data[normId]) {
    delete data[normId];
    saveData(data);
    return true;
  }
  return false;
}

/**
 * Perbarui atau set password untuk sesi tempmail user
 */
function updateUserTempmailPassword(userId, newPassword) {
  const normId = normalizeUserId(userId);
  if (!normId || !newPassword) return null;

  const data = loadData();
  if (!data[normId]) return null;

  data[normId].password = newPassword;
  data[normId].updatedAt = new Date().toISOString();
  saveData(data);
  return data[normId];
}

module.exports = {
  loadData,
  saveData,
  normalizeUserId,
  getUserTempmail,
  saveUserTempmail,
  updateUserTempmailPassword,
  updateCachedMessages,
  getCachedMessage,
  deleteUserTempmail
};
