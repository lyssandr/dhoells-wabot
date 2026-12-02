const { downloadMediaMessage } = require("@whiskeysockets/baileys");
const path = require("path");

let pdfParse = null;
try { pdfParse = require("pdf-parse"); } catch (e) {}

let mammoth = null;
try { mammoth = require("mammoth"); } catch (e) {}

let xlsx = null;
try { xlsx = require("xlsx"); } catch (e) {}

// Daftar ekstensi file program dan teks yang didukung untuk pembacaan langsung
const CODE_AND_TEXT_EXTENSIONS = new Set([
  "js", "mjs", "cjs", "ts", "tsx", "jsx",
  "py", "pyw", "java", "c", "cpp", "cc", "cxx", "h", "hpp", "cs",
  "html", "htm", "css", "scss", "sass", "less",
  "json", "sql", "php", "rb", "go", "rs", "dart", "vue", "swift", "kt",
  "sh", "bash", "zsh", "bat", "cmd", "ps1",
  "yaml", "yml", "xml", "md", "txt", "log", "env", "ini", "toml", "conf",
  "csv", "tsv", "diff", "patch", "dockerfile", "makefile", "r", "lua", "asm"
]);

// Helper untuk unwrap pesan
function unwrap(msg) {
  if (!msg) return null;
  let m = msg;
  if (m.ephemeralMessage?.message) m = m.ephemeralMessage.message;
  if (m.viewOnceMessage?.message) m = m.viewOnceMessage.message;
  if (m.viewOnceMessageV2?.message) m = m.viewOnceMessageV2.message;
  if (m.documentWithCaptionMessage?.message) m = m.documentWithCaptionMessage.message;
  return m;
}

/**
 * Mendeteksi apakah pesan saat ini atau pesan yang di-quote memiliki media gambar atau dokumen
 */
function detectMediaFromMessage(m, quoted) {
  const realCurrent = unwrap(m.message);
  const realQuoted = quoted ? unwrap(quoted.message) : null;

  // 1. Cek pada pesan utama saat ini
  if (realCurrent) {
    if (realCurrent.imageMessage) {
      return {
        hasMedia: true,
        type: "image",
        mediaMessage: { key: m.key, message: realCurrent },
        mimetype: realCurrent.imageMessage.mimetype || "image/jpeg",
        fileName: "image.jpg",
        caption: realCurrent.imageMessage.caption || "",
        isQuoted: false
      };
    }
    if (realCurrent.documentMessage) {
      const doc = realCurrent.documentMessage;
      return {
        hasMedia: true,
        type: "document",
        mediaMessage: { key: m.key, message: realCurrent },
        mimetype: doc.mimetype || "application/octet-stream",
        fileName: doc.fileName || "document.txt",
        caption: doc.caption || "",
        isQuoted: false
      };
    }
  }

  // 2. Cek pada pesan yang di-quote/dibalas
  if (realQuoted) {
    if (realQuoted.imageMessage) {
      return {
        hasMedia: true,
        type: "image",
        mediaMessage: {
          key: {
            remoteJid: m.key.remoteJid,
            id: quoted.stanzaId,
            participant: quoted.rawSender
          },
          message: realQuoted
        },
        mimetype: realQuoted.imageMessage.mimetype || "image/jpeg",
        fileName: "image.jpg",
        caption: realQuoted.imageMessage.caption || "",
        isQuoted: true
      };
    }
    if (realQuoted.documentMessage) {
      const doc = realQuoted.documentMessage;
      return {
        hasMedia: true,
        type: "document",
        mediaMessage: {
          key: {
            remoteJid: m.key.remoteJid,
            id: quoted.stanzaId,
            participant: quoted.rawSender
          },
          message: realQuoted
        },
        mimetype: doc.mimetype || "application/octet-stream",
        fileName: doc.fileName || "document.txt",
        caption: doc.caption || "",
        isQuoted: true
      };
    }
  }

  return { hasMedia: false, type: null };
}

/**
 * Download buffer media secara aman dengan timeout
 */
async function downloadMediaBuffer(mediaMessage, sock) {
  try {
    const downloadPromise = downloadMediaMessage(
      mediaMessage,
      "buffer",
      {},
      {
        reuploadRequest: sock?.updateMediaMessage
      }
    );

    const timeoutPromise = new Promise((_, reject) =>
      setTimeout(() => reject(new Error("Timeout download media (15 detik)")), 15000)
    );

    const buffer = await Promise.race([downloadPromise, timeoutPromise]);
    return buffer;
  } catch (err) {
    console.error("Gagal download media:", err.message);
    throw err;
  }
}

/**
 * Memproses buffer media menjadi payload yang siap dikonsumsi model AI
 * Mendukung Multimodal Image Vision, Dokumen PDF (Full Page Parser), Word (.docx), Excel (.xlsx/.csv), dan File Kode Program
 */
async function processMediaPayload(buffer, mediaInfo) {
  if (!buffer || !Buffer.isBuffer(buffer)) return null;

  const fileName = mediaInfo.fileName || "file";
  const ext = (path.extname(fileName).slice(1) || "").toLowerCase();
  const mimetype = (mediaInfo.mimetype || "").toLowerCase();
  const sizeKb = (buffer.length / 1024).toFixed(1);

  // A. Jika berupa Gambar (Image Vision)
  const isImageMime = mimetype.startsWith("image/");
  const isImageExt = ["jpg", "jpeg", "png", "webp", "gif", "bmp"].includes(ext);

  if (mediaInfo.type === "image" || isImageMime || isImageExt) {
    let cleanMime = mimetype;
    if (!cleanMime || !cleanMime.startsWith("image/")) {
      cleanMime = ext === "png" ? "image/png" : "image/jpeg";
    }
    return {
      type: "image",
      mimeType: cleanMime,
      base64: buffer.toString("base64"),
      fileName,
      sizeKb
    };
  }

  // B. Jika berupa Dokumen PDF (PDF Parser Canggih)
  if (ext === "pdf" || mimetype.includes("pdf")) {
    if (pdfParse) {
      try {
        const pdfData = await pdfParse(buffer);
        let extractedText = (pdfData.text || "").trim();
        const numPages = pdfData.numpages || 1;

        if (extractedText.length > 50000) {
          extractedText = extractedText.slice(0, 50000) + "\n\n... [Sisa teks dokumen PDF dipotong batas keamanan 50.000 karakter]";
        }

        if (extractedText.length > 20) {
          return {
            type: "file",
            isText: true,
            fileName,
            ext: "pdf",
            sizeKb,
            numPages,
            content: `[DOKUMEN PDF KULIAH / PRAKTIKUM: "${fileName}" | ${numPages} Halaman | Ukuran: ${sizeKb} KB]\n\n--- AWAL ISI DOKUMEN PDF ---\n${extractedText}\n--- AKHIR ISI DOKUMEN PDF ---`
          };
        }
      } catch (errPdf) {
        console.warn("[MEDIA PARSER] pdf-parse warning:", errPdf.message);
      }
    }
  }

  // C. Jika berupa Dokumen Microsoft Word (.docx / .doc)
  if (ext === "docx" || ext === "doc" || mimetype.includes("wordprocessingml") || mimetype.includes("msword")) {
    if (mammoth) {
      try {
        const docResult = await mammoth.extractRawText({ buffer });
        let extractedDoc = (docResult.value || "").trim();

        if (extractedDoc.length > 50000) {
          extractedDoc = extractedDoc.slice(0, 50000) + "\n\n... [Sisa isi dokumen Word dipotong batas keamanan 50.000 karakter]";
        }

        if (extractedDoc.length > 10) {
          return {
            type: "file",
            isText: true,
            fileName,
            ext: "docx",
            sizeKb,
            content: `[DOKUMEN MICROSOFT WORD (.docx): "${fileName}" | Ukuran: ${sizeKb} KB]\n\n--- AWAL ISI DOKUMEN WORD ---\n${extractedDoc}\n--- AKHIR ISI DOKUMEN WORD ---`
          };
        }
      } catch (errDoc) {
        console.warn("[MEDIA PARSER] mammoth warning:", errDoc.message);
      }
    }
  }

  // D. Jika berupa File Spreadsheet Excel (.xlsx / .xls / .csv)
  if (ext === "xlsx" || ext === "xls" || ext === "csv" || mimetype.includes("spreadsheet") || mimetype.includes("excel")) {
    if (xlsx) {
      try {
        const workbook = xlsx.read(buffer, { type: "buffer" });
        const sheetOutputs = [];

        for (const sheetName of workbook.SheetNames) {
          const sheet = workbook.Sheets[sheetName];
          const csvText = xlsx.utils.sheet_to_csv(sheet);
          if (csvText && csvText.trim()) {
            sheetOutputs.push(`[Sheet: "${sheetName}"]\n${csvText.trim()}`);
          }
        }

        let fullCsv = sheetOutputs.join("\n\n---\n\n");
        if (fullCsv.length > 50000) {
          fullCsv = fullCsv.slice(0, 50000) + "\n\n... [Sisa baris tabel Excel dipotong batas keamanan]";
        }

        if (fullCsv.length > 10) {
          return {
            type: "file",
            isText: true,
            fileName,
            ext: ext || "xlsx",
            sizeKb,
            content: `[DATA SPREADSHEET EXCEL / CSV: "${fileName}" | ${workbook.SheetNames.length} Sheet | Ukuran: ${sizeKb} KB]\n\n--- AWAL TABEL EXCEL ---\n${fullCsv}\n--- AKHIR TABEL EXCEL ---`
          };
        }
      } catch (errXls) {
        console.warn("[MEDIA PARSER] xlsx warning:", errXls.message);
      }
    }
  }

  // E. Jika berupa File Program / Dokumen Teks Kodingan
  const isCodeOrText =
    CODE_AND_TEXT_EXTENSIONS.has(ext) ||
    mimetype.startsWith("text/") ||
    mimetype.includes("json") ||
    mimetype.includes("javascript") ||
    mimetype.includes("xml") ||
    mimetype.includes("yaml") ||
    mimetype.includes("shell");

  if (isCodeOrText) {
    let textContent = buffer.toString("utf8");
    let isTruncated = false;

    if (textContent.length > 50000) {
      textContent = textContent.slice(0, 50000) + "\n\n... [Konten file dipotong karena melebihi batas 50.000 karakter]";
      isTruncated = true;
    }

    return {
      type: "file",
      isText: true,
      fileName,
      ext: ext || "txt",
      sizeKb,
      isTruncated,
      content: textContent
    };
  }

  // F. Format file biner lainnya
  return {
    type: "file",
    isText: false,
    fileName,
    ext: ext || "bin",
    sizeKb,
    content: `[File terlampir: ${fileName}, format: .${ext || "bin"}, ukuran: ${sizeKb} KB]`
  };
}

module.exports = {
  detectMediaFromMessage,
  downloadMediaBuffer,
  processMediaPayload,
  CODE_AND_TEXT_EXTENSIONS
};
