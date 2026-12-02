const crypto = require("crypto");

/**
 * Karakter yang digunakan untuk pembuatan password super kuat
 */
const CHAR_SETS = {
  uppercase: "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
  lowercase: "abcdefghijklmnopqrstuvwxyz",
  numbers: "0123456789",
  symbols: "!@#$%^&*()_+-=[]{}|;:,.<>?"
};

/**
 * Generate password super kuat dengan entropi tinggi dan jaminan kombinasi karakter lengkap
 * Menggunakan crypto.randomInt (CSPRNG) untuk keamanan kriptografi maksimal.
 *
 * @param {number} length - Panjang password (default: 16 karakter, minimum: 12, maksimum: 64)
 * @param {object} options - Opsi konfigurasi
 * @returns {object} { password, length, strength, entropyBits }
 */
function generateSuperStrongPassword(length = 16, options = {}) {
  const targetLength = Math.max(12, Math.min(64, parseInt(length, 10) || 16));
  const {
    includeUppercase = true,
    includeLowercase = true,
    includeNumbers = true,
    includeSymbols = true
  } = options;

  let pool = "";
  const guaranteedChars = [];

  if (includeUppercase) {
    pool += CHAR_SETS.uppercase;
    // Jamin minimal 3 huruf kapital
    for (let i = 0; i < 3; i++) {
      guaranteedChars.push(CHAR_SETS.uppercase[crypto.randomInt(0, CHAR_SETS.uppercase.length)]);
    }
  }

  if (includeLowercase) {
    pool += CHAR_SETS.lowercase;
    // Jamin minimal 3 huruf kecil
    for (let i = 0; i < 3; i++) {
      guaranteedChars.push(CHAR_SETS.lowercase[crypto.randomInt(0, CHAR_SETS.lowercase.length)]);
    }
  }

  if (includeNumbers) {
    pool += CHAR_SETS.numbers;
    // Jamin minimal 3 angka
    for (let i = 0; i < 3; i++) {
      guaranteedChars.push(CHAR_SETS.numbers[crypto.randomInt(0, CHAR_SETS.numbers.length)]);
    }
  }

  if (includeSymbols) {
    pool += CHAR_SETS.symbols;
    // Jamin minimal 3 simbol khusus
    for (let i = 0; i < 3; i++) {
      guaranteedChars.push(CHAR_SETS.symbols[crypto.randomInt(0, CHAR_SETS.symbols.length)]);
    }
  }

  if (!pool) {
    pool = CHAR_SETS.uppercase + CHAR_SETS.lowercase + CHAR_SETS.numbers + CHAR_SETS.symbols;
  }

  // Isi sisa karakter hingga mencapai targetLength
  const remainingCount = Math.max(0, targetLength - guaranteedChars.length);
  for (let i = 0; i < remainingCount; i++) {
    guaranteedChars.push(pool[crypto.randomInt(0, pool.length)]);
  }

  // Acak urutan karakter menggunakan Fisher-Yates shuffle dengan crypto CSPRNG
  for (let i = guaranteedChars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    [guaranteedChars[i], guaranteedChars[j]] = [guaranteedChars[j], guaranteedChars[i]];
  }

  const password = guaranteedChars.slice(0, targetLength).join("");
  const poolSize = pool.length;
  const entropyBits = Math.round(targetLength * Math.log2(poolSize));

  return {
    password,
    length: targetLength,
    strength: "SUPER STRONG",
    poolSize,
    entropyBits,
    hasUppercase: /[A-Z]/.test(password),
    hasLowercase: /[a-z]/.test(password),
    hasNumbers: /[0-9]/.test(password),
    hasSymbols: /[^A-Za-z0-9]/.test(password)
  };
}

module.exports = {
  generateSuperStrongPassword,
  CHAR_SETS
};
