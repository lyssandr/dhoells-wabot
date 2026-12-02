/**
 * ownerGate.js — SATU-SATUNYA sumber kebenaran status Owner BOTWATSAP.
 *
 * ATURAN ABSOLUT:
 * - Owner HANYA nomor Musa: 6285975216127 (atau LID WhatsApp-nya 143362233520260).
 * - BUKAN nomor bot, BUKAN fromMe (pesan dari akun bot sendiri), BUKAN akhiran
 *   nomor (endsWith), BUKAN daftar config.owners, BUKAN klaim di teks pesan,
 *   nama profil, atau isi memori.
 * - Semua pengecekan owner di seluruh bot WAJIB lewat fungsi di file ini.
 *   Jangan pernah menulis ulang logika owner di file lain.
 */

const OWNER_NUMBER = "6285975216127";
const OWNER_LID = "143362233520260";

/**
 * Normalisasi nomor telepon ke format kanonik Indonesia (62xx).
 * "085975216127" -> "6285975216127"; "6285975216127" tetap.
 * LID (15 digit, bukan awalan 62/08) dikembalikan apa adanya.
 */
function normalizePhoneNumber(value) {
  if (value === null || value === undefined) return "";
  let digits = String(value).replace(/[^0-9]/g, "");
  if (digits.startsWith("0")) digits = "62" + digits.slice(1);
  else if (/^8\d{9,11}$/.test(digits)) digits = "62" + digits;
  return digits;
}

/**
 * True HANYA jika nilai yang diberikan adalah nomor owner atau LID owner,
 * setelah normalisasi. Perbandingan EXACT — tidak ada endsWith / substring.
 */
function isOwnerNumber(value) {
  if (value === null || value === undefined) return false;
  const digits = String(value).replace(/[^0-9]/g, "");
  if (!digits) return false;
  if (digits === OWNER_LID) return true;
  return normalizePhoneNumber(value) === OWNER_NUMBER;
}

/**
 * Verifikasi identitas owner dari hasil resolusi pengirim (jidHelper).
 * True hanya jika salah satu dari resolvedNumber / rawNumber / senderLid
 * adalah nomor atau LID owner. fromMe TIDAK PERNAH dihitung di sini.
 */
function isOwnerIdentity(identity) {
  const id = identity || {};
  return [id.resolvedNumber, id.rawNumber, id.senderLid].some(
    (v) => v && isOwnerNumber(v)
  );
}

/**
 * Cek apakah sebuah nama panggilan mencoba menyamar sebagai identitas
 * yang dilindungi (Musa / Owner / Admin / Claryn / ...).
 * Pencocokan per kata + bentuk gabungan ("MusaAbdul"), jadi "Musa.",
 * "Musa  Abdul", atau "si Musa" tetap ketangkap, tapi nama asli yang
 * kebetulan mengandung potongan huruf itu (mis. "Musafir") tidak kena.
 */
const RESERVED_IDENTITY_WORDS = [
  "musa",
  "musa abdul",
  "owner",
  "admin",
  "creator",
  "claryn",
  "developer",
  "root"
];

function isReservedIdentityName(name) {
  if (!name || typeof name !== "string") return false;
  const words = name
    .toLowerCase()
    .replace(/[^a-z\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  if (words.some((w) => RESERVED_IDENTITY_WORDS.includes(w))) return true;
  const squashed = words.join("");
  return squashed === "musaabdul" || squashed === "musa";
}

module.exports = {
  OWNER_NUMBER,
  OWNER_LID,
  normalizePhoneNumber,
  isOwnerNumber,
  isOwnerIdentity,
  isReservedIdentityName
};
