const config = require("../../config");

function getBaseUrl() {
  return (config.tempmail && config.tempmail.baseUrl) || "https://inbox.googie.web.id";
}

function getApiKey() {
  return (config.tempmail && config.tempmail.apiKey) || "";
}

/**
 * Konversi konten HTML email ke format teks yang rapi dan mudah dibaca di WhatsApp
 */
function cleanEmailHtml(html) {
  if (!html) return "";
  let text = String(html);

  // Hapus tag style dan script
  text = text.replace(/<style[^>]*>[\s\S]*?<\/style>/gi, "");
  text = text.replace(/<script[^>]*>[\s\S]*?<\/script>/gi, "");

  // Format link agar URL tetap terlihat: <a href="url">teks</a> -> teks (url)
  text = text.replace(/<a\s+(?:[^>]*?\s+)?href=["']([^"']*)["'][^>]*>(.*?)<\/a>/gi, (match, url, label) => {
    const cleanLabel = label.replace(/<[^>]+>/g, "").trim();
    if (!cleanLabel || cleanLabel === url) return url;
    return `${cleanLabel} (${url})`;
  });

  // Konversi line break dan paragraf
  text = text.replace(/<br\s*[\/]?>/gi, "\n");
  text = text.replace(/<\/p>/gi, "\n\n");
  text = text.replace(/<\/div>/gi, "\n");
  text = text.replace(/<\/tr>/gi, "\n");
  text = text.replace(/<\/li>/gi, "\n");
  text = text.replace(/<li[^>]*>/gi, "• ");

  // Hapus sisa tag HTML lainnya
  text = text.replace(/<[^>]+>/g, "");

  // Decode entitas HTML umum
  text = text
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&copy;/g, "©");

  // Rapikan enter berlebih
  return text.replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * Format timestamp milidetik / ISO string ke WIB
 */
function formatTimeWIB(time) {
  if (!time) return "-";
  try {
    const date = new Date(time);
    if (isNaN(date.getTime())) return String(time);

    return date.toLocaleString("id-ID", {
      timeZone: "Asia/Jakarta",
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit"
    }) + " WIB";
  } catch {
    return String(time);
  }
}

/**
 * Format sisa durasi masa aktif
 */
function formatRemainingTime(expiresAt) {
  if (!expiresAt) return "";
  const now = Date.now();
  const diff = expiresAt - now;
  if (diff <= 0) return "Sudah Kedaluwarsa";

  const diffHours = Math.floor(diff / (1000 * 60 * 60));
  const diffDays = Math.floor(diffHours / 24);

  if (diffDays > 0) {
    const sisaJam = diffHours % 24;
    return sisaJam > 0 ? `~${diffDays} hari ${sisaJam} jam lagi` : `~${diffDays} hari lagi`;
  }
  const diffMinutes = Math.floor(diff / (1000 * 60));
  if (diffHours > 0) {
    return `~${diffHours} jam lagi`;
  }
  return `~${diffMinutes} menit lagi`;
}

/**
 * Buat akun Temporary Email baru
 * POST /api/tempmail
 */
async function createTempmail() {
  const url = `${getBaseUrl()}/api/tempmail`;
  const apiKey = getApiKey();

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "X-API-Key": apiKey,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({}),
      signal: AbortSignal.timeout(15000)
    });

    const data = await response.json().catch(() => null);

    if (!response.ok) {
      const errMsg = (data && data.error && data.error.message) || `HTTP error ${response.status}`;
      return { success: false, error: errMsg };
    }

    if (!data || !data.address || !data.accessToken) {
      return { success: false, error: "Format respon API tidak sesuai." };
    }

    return {
      success: true,
      data: {
        address: data.address,
        accessToken: data.accessToken,
        expiresAt: data.expiresAt,
        inboxUrl: data.inboxUrl
      }
    };
  } catch (err) {
    console.error("Error createTempmail:", err.message);
    return {
      success: false,
      error: err.name === "TimeoutError" ? "Koneksi ke server tempmail timeout." : err.message
    };
  }
}

/**
 * Membaca daftar pesan masuk di inbox
 * GET /api/tempmail/messages
 */
async function getInboxMessages(accessToken) {
  if (!accessToken) {
    return { success: false, error: "Access token tidak ditemukan." };
  }

  const url = `${getBaseUrl()}/api/tempmail/messages`;
  const apiKey = getApiKey();

  try {
    const response = await fetch(url, {
      method: "GET",
      headers: {
        "X-API-Key": apiKey,
        "Authorization": `Bearer ${accessToken}`
      },
      signal: AbortSignal.timeout(15000)
    });

    const data = await response.json().catch(() => null);

    if (!response.ok) {
      const errCode = data?.error?.code;
      const errMsg = data?.error?.message || `HTTP ${response.status}`;
      if (errCode === "INBOX_UNAVAILABLE" || response.status === 404 || response.status === 401) {
        return {
          success: false,
          expired: true,
          error: "Inbox tidak tersedia atau sudah kedaluwarsa."
        };
      }
      return { success: false, error: errMsg };
    }

    const messages = Array.isArray(data?.messages) ? data.messages : [];
    const inboxInfo = data?.inbox || {};

    return {
      success: true,
      inbox: inboxInfo,
      messages
    };
  } catch (err) {
    console.error("Error getInboxMessages:", err.message);
    return {
      success: false,
      error: err.name === "TimeoutError" ? "Koneksi ke server tempmail timeout." : err.message
    };
  }
}

/**
 * Mengambil detail isi pesan email tertentu
 * GET /api/tempmail/messages/<messageId>
 */
async function getMessageDetail(accessToken, messageId) {
  if (!accessToken) {
    return { success: false, error: "Access token tidak ditemukan." };
  }
  if (!messageId) {
    return { success: false, error: "Message ID diperlukan." };
  }

  const url = `${getBaseUrl()}/api/tempmail/messages/${encodeURIComponent(messageId)}`;
  const apiKey = getApiKey();

  try {
    const response = await fetch(url, {
      method: "GET",
      headers: {
        "X-API-Key": apiKey,
        "Authorization": `Bearer ${accessToken}`
      },
      signal: AbortSignal.timeout(15000)
    });

    const data = await response.json().catch(() => null);

    if (!response.ok) {
      const errMsg = data?.error?.message || `HTTP ${response.status}`;
      return { success: false, error: errMsg };
    }

    const messageData = data?.message || data;
    return {
      success: true,
      message: messageData
    };
  } catch (err) {
    console.error("Error getMessageDetail:", err.message);
    return {
      success: false,
      error: err.name === "TimeoutError" ? "Koneksi ke server tempmail timeout." : err.message
    };
  }
}

module.exports = {
  createTempmail,
  getInboxMessages,
  getMessageDetail,
  cleanEmailHtml,
  formatTimeWIB,
  formatRemainingTime
};
