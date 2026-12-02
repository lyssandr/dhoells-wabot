// NETRA Core — mesin OSINT untuk command .netra (owner only).
// Prinsip: setiap cek adalah lookup beneran. Tidak ada fungsi palsu
// yang cuma cetak link. Kalau sebuah sumber gagal, lapor gagal,
// jangan pura pura berhasil. API key opsional dibaca dari env:
//   GOOGLE_CSE_KEY + GOOGLE_CSE_CX (Google Custom Search, gratis 100/hari)
//   NUMVERIFY_KEY (numverify.com, gratis 100/bulan)
// Tanpa key, modul nomor tetap jalan penuh via libphonenumber + WhatsApp.
const dns = require("dns").promises;
const libphonenumber = require("google-libphonenumber");

const PhoneNumberUtil = libphonenumber.PhoneNumberUtil;
const PhoneNumberFormat = libphonenumber.PhoneNumberFormat;
const PhoneNumberType = libphonenumber.PhoneNumberType;
const phoneUtil = PhoneNumberUtil.getInstance();

// Tabel prefix operator Indonesia (4 digit, setelah +62).
const ID_CARRIERS = [
  { prefixes: ["0811", "0812", "0813", "0821", "0822", "0823", "0851", "0852", "0853"], name: "Telkomsel" },
  { prefixes: ["0814", "0815", "0816", "0855", "0856", "0857", "0858"], name: "Indosat Ooredoo" },
  { prefixes: ["0817", "0818", "0819", "0859", "0877", "0878"], name: "XL Axiata" },
  { prefixes: ["0895", "0896", "0897", "0898", "0899"], name: "Tri (3)" },
  { prefixes: ["0831", "0832", "0833", "0838"], name: "AXIS" },
  { prefixes: ["0881", "0882", "0883", "0884", "0885", "0886", "0887", "0888", "0889"], name: "Smartfren" },
];

function idCarrier(national) {
  const digits = String(national || "").replace(/\D/g, "");
  for (const c of ID_CARRIERS) {
    for (const p of c.prefixes) {
      if (digits.startsWith(p)) return c.name;
    }
  }
  return null;
}

function fetchTimeout(url, opts = {}, ms = 10000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  return fetch(url, { ...opts, signal: ctrl.signal }).finally(() => clearTimeout(t));
}

// ---------- NOMOR HP ----------
function parsePhone(raw) {
  const cleaned = String(raw || "").trim().replace(/[\s.()]/g, "");
  if (!cleaned) return { ok: false, error: "Nomor kosong." };
  let candidate = cleaned;
  if (/^08\d{7,12}$/.test(candidate)) candidate = "+62" + candidate.slice(1);
  else if (/^62\d{8,13}$/.test(candidate)) candidate = "+" + candidate;
  else if (!candidate.startsWith("+")) candidate = "+" + candidate;
  let num;
  try {
    num = phoneUtil.parse(candidate, "ID");
  } catch (e) {
    return { ok: false, error: "Nomor tidak bisa diparse." };
  }
  const valid = phoneUtil.isValidNumber(num);
  const possible = phoneUtil.isPossibleNumber(num);
  const region = phoneUtil.getRegionCodeForNumber(num);
  const typeNum = phoneUtil.getNumberType(num);
  const typeName = {
    [PhoneNumberType.FIXED_LINE]: "Fixed Line",
    [PhoneNumberType.MOBILE]: "Seluler",
    [PhoneNumberType.FIXED_LINE_OR_MOBILE]: "Fixed / Seluler",
    [PhoneNumberType.TOLL_FREE]: "Bebas Pulsa",
    [PhoneNumberType.PREMIUM_RATE]: "Premium",
    [PhoneNumberType.VOIP]: "VoIP",
    [PhoneNumberType.PERSONAL_NUMBER]: "Personal",
    [PhoneNumberType.PAGER]: "Pager",
    [PhoneNumberType.UAN]: "UAN",
    [PhoneNumberType.VOICEMAIL]: "Voicemail",
    [PhoneNumberType.UNKNOWN]: "Tidak diketahui",
  }[typeNum] || "Tidak diketahui";
  const national = phoneUtil.format(num, PhoneNumberFormat.NATIONAL);
  const intl = phoneUtil.format(num, PhoneNumberFormat.INTERNATIONAL);
  const e164 = phoneUtil.format(num, PhoneNumberFormat.E164);
  const carrier = region === "ID" ? idCarrier(national) : null;
  return {
    ok: true,
    valid,
    possible,
    region,
    type: typeName,
    national,
    intl,
    e164,
    carrier,
    countryCallingCode: num.getCountryCode(),
  };
}

function readKeyFile(path) {
  try {
    return require("fs").readFileSync(path, "utf8").trim();
  } catch (_) {
    return "";
  }
}

async function serperSearch(query) {
  const key = process.env.SERPER_KEY || readKeyFile("/home/agentuser/.serper-key");
  if (!key) return null;
  try {
    const res = await fetchTimeout("https://google.serper.dev/search", {
      method: "POST",
      headers: { "X-API-KEY": key, "Content-Type": "application/json" },
      body: JSON.stringify({ q: query, num: 5 }),
    }, 12000);
    if (!res.ok) return { skipped: false, error: "Pencarian web balas HTTP " + res.status };
    const data = await res.json();
    const items = (data.organic || []).map((it) => ({ title: it.title, link: it.link }));
    return { skipped: false, count: items.length, items };
  } catch (e) {
    return { skipped: false, error: "Pencarian web gagal: " + (e.message || e) };
  }
}

async function googleSearchNumber(query) {
  const viaSerper = await serperSearch(query);
  if (viaSerper) return viaSerper;
  const key = process.env.GOOGLE_CSE_KEY || readKeyFile("/home/agentuser/.google-cse-key");
  const cx = process.env.GOOGLE_CSE_CX || readKeyFile("/home/agentuser/.google-cse-cx");
  if (!key || !cx) return { skipped: true, reason: "API key pencarian web belum dipasang." };
  try {
    const url = "https://www.googleapis.com/customsearch/v1?key=" + encodeURIComponent(key)
      + "&cx=" + encodeURIComponent(cx) + "&q=" + encodeURIComponent(query) + "&num=5";
    const res = await fetchTimeout(url, {}, 12000);
    if (!res.ok) return { skipped: false, error: "Pencarian web balas HTTP " + res.status };
    const data = await res.json();
    const items = (data.items || []).map((it) => ({ title: it.title, link: it.link }));
    return { skipped: false, count: items.length, items };
  } catch (e) {
    return { skipped: false, error: "Pencarian web gagal: " + (e.message || e) };
  }
}

async function numverifyCheck(e164) {
  const key = process.env.NUMVERIFY_KEY || readKeyFile("/home/agentuser/.numverify-key");
  if (!key) return { skipped: true, reason: "Validasi operator belum dipasang." };
  try {
    const url = "https://apilayer.net/api/validate?access_key=" + encodeURIComponent(key)
      + "&number=" + encodeURIComponent(e164) + "&format=1";
    const res = await fetchTimeout(url, {}, 12000);
    if (!res.ok) return { skipped: false, error: "Validasi operator balas HTTP " + res.status };
    const d = await res.json();
    if (d.error) return { skipped: false, error: "Validasi operator: " + (d.error.info || "error") };
    return {
      skipped: false,
      valid: d.valid,
      country: d.country_name,
      location: d.location,
      carrier: d.carrier,
      lineType: d.line_type,
    };
  } catch (e) {
    return { skipped: false, error: "Validasi operator gagal: " + (e.message || e) };
  }
}

// ---------- IP ----------
function isIP(str) {
  return /^(?:\d{1,3}\.){3}\d{1,3}$/.test(String(str || "").trim())
    && String(str).split(".").every((o) => Number(o) <= 255);
}

async function checkIP(ip) {
  try {
    const fields = "status,message,country,countryCode,regionName,city,zip,lat,lon,timezone,isp,org,as,mobile,proxy,hosting,query";
    const res = await fetchTimeout("http://ip-api.com/json/" + encodeURIComponent(ip) + "?fields=" + fields, {}, 12000);
    if (!res.ok) return { ok: false, error: "Geolokasi balas HTTP " + res.status };
    const d = await res.json();
    if (d.status !== "success") return { ok: false, error: d.message || "IP tidak ditemukan." };
    return { ok: true, data: d };
  } catch (e) {
    return { ok: false, error: "Geolokasi gagal: " + (e.message || e) };
  }
}

// ---------- EMAIL ----------
function isEmail(str) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(str || "").trim());
}

async function checkEmail(email) {
  const out = { ok: true, format: true, domain: email.split("@")[1] || "" };
  try {
    const mx = await dns.resolveMx(out.domain);
    out.mx = mx.map((r) => r.exchange).sort();
    out.mxOk = mx.length > 0;
  } catch (e) {
    out.mx = [];
    out.mxOk = false;
    out.mxError = "Domain tidak punya MX record (email tidak bisa diterima).";
  }
  return out;
}

async function checkInstagramExists(query) {
  try {
    const res = await fetchTimeout("https://www.instagram.com/api/v1/web/accounts/account_recovery_send_ajax/", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36",
        "Referer": "https://www.instagram.com/accounts/password/reset/",
        "Origin": "https://www.instagram.com",
        "X-Csrftoken": "missing",
      },
      body: "email_or_username=" + encodeURIComponent(query),
    }, 12000);
    if (res.status === 429) return { ok: false, error: "Instagram membatasi permintaan (429), coba lagi nanti." };
    if (!res.ok) return { ok: false, error: "Instagram balas HTTP " + res.status };
    const d = await res.json().catch(() => ({}));
    if (d.status === "ok") return { ok: true, exists: true };
    if (d.status === "fail") return { ok: true, exists: false };
    return { ok: false, error: "Respons Instagram tidak dikenal." };
  } catch (e) {
    return { ok: false, error: "Instagram gagal: " + (e.message || e) };
  }
}

module.exports = {
  parsePhone,
  idCarrier,
  googleSearchNumber,
  numverifyCheck,
  isIP,
  checkIP,
  isEmail,
  checkEmail,
  checkInstagramExists,
};
