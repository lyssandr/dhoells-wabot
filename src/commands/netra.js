const config = require("../../config");
const core = require("../utils/netraCore");

// NETRA — OSINT versi kita, super akurat (owner only).
// .netra nomor <nomor>  : validasi nomor + cek WhatsApp beneran
// .netra user <username>: lacak username (Sherlock, hasil otomatis)
// .netra email <email>  : validasi email + MX + cek Instagram
// .netra ip <ip>        : geolokasi + ISP + reputasi dasar
// .netra <query>        : auto deteksi tipe dari bentuk query
// API key opsional (nanti): GOOGLE_CSE_KEY + GOOGLE_CSE_CX,
// NUMVERIFY_KEY. Tanpa key, modul nomor tetap jalan penuh.

const HELP = `🔍 *NETRA OSINT*

Pakai:
\`${config.prefix}netra nomor <nomor>\`
\`${config.prefix}netra user <username>\`
\`${config.prefix}netra email <email>\`
\`${config.prefix}netra ip <ip>\`

Bisa juga langsung:
\`${config.prefix}netra 081234567890\`
\`${config.prefix}netra 8.8.8.8\`
\`${config.prefix}netra nama@email.com\`

Khusus owner.`;

function detectType(q) {
  if (!q) return null;
  if (core.isEmail(q)) return "email";
  if (core.isIP(q)) return "ip";
  if (/^\+?\d[\d\s.()]{7,16}$/.test(q)) return "nomor";
  if (/^[A-Za-z0-9._-]{1,40}$/.test(q)) return "user";
  return null;
}

module.exports = {
  name: "netra",
  aliases: ["osintku", "lacakku"],
  description: "OSINT versi kita: nomor, username, email, IP (owner only)",
  execute: async ({ sock, from, m, text, isOwner, args }) => {
    if (!isOwner) {
      return await sock.sendMessage(
        from,
        { text: "⚠️ *NETRA khusus owner ya, kak.*" },
        { quoted: m }
      );
    }

    const rawArgs = (args && args.length ? args : String(text || "").trim().split(/\s+/).filter(Boolean));
    if (!rawArgs.length) {
      return await sock.sendMessage(from, { text: HELP }, { quoted: m });
    }

    let type = null;
    let query = "";
    const first = String(rawArgs[0] || "").toLowerCase();
    if (["nomor", "number", "hp", "telp", "phone"].includes(first)) {
      type = "nomor";
      query = rawArgs.slice(1).join("").trim();
    } else if (["user", "username", "nama"].includes(first)) {
      type = "user";
      query = String(rawArgs[1] || "").trim();
    } else if (["email", "mail"].includes(first)) {
      type = "email";
      query = String(rawArgs[1] || "").trim();
    } else if (["ip", "ipaddress"].includes(first)) {
      type = "ip";
      query = String(rawArgs[1] || "").trim();
    } else {
      query = rawArgs.join(" ").trim();
      type = detectType(query);
    }

    if (!query || !type) {
      return await sock.sendMessage(
        from,
        { text: "⚠️ Query tidak dikenali.\n\n" + HELP },
        { quoted: m }
      );
    }

    try {
      if (type === "nomor") return await runNomor({ sock, from, m, query });
      if (type === "user") return await runUser({ sock, from, m, text, isOwner, args: [query] });
      if (type === "email") return await runEmail({ sock, from, m, query });
      if (type === "ip") return await runIP({ sock, from, m, query });
    } catch (e) {
      console.error("[netra] error:", e);
      return await sock.sendMessage(
        from,
        { text: "⚠️ NETRA gagal jalan: " + (e && e.message ? e.message : e) + "\nCoba lagi nanti ya, Mas." },
        { quoted: m }
      );
    }
  },
};

async function runNomor({ sock, from, m, query }) {
  const p = core.parsePhone(query);
  if (!p.ok) {
    return await sock.sendMessage(from, { text: "⚠️ " + p.error }, { quoted: m });
  }
  if (!p.valid) {
    return await sock.sendMessage(
      from,
      { text: `🔍 *NETRA NOMOR*\n\nNomor: ${p.intl}\nValid: ❌ TIDAK VALID\nMungkin: ${p.possible ? "Ya" : "Tidak"}\n\nNomor ini bukan nomor yang valid. Cek lagi angkanya ya, Mas.` },
      { quoted: m }
    );
  }

  const jid = p.e164.replace("+", "") + "@s.whatsapp.net";

  // Cek WhatsApp beneran via koneksi bot sendiri (bukan link).
  let wa = { checked: false };
  try {
    const res = await sock.onWhatsApp(jid);
    const hit = Array.isArray(res) ? res[0] : null;
    wa = { checked: true, exists: !!(hit && hit.exists) };
    if (wa.exists) {
      try {
        wa.pic = await sock.profilePictureUrl(jid, "image");
      } catch (_) { wa.pic = null; }
      try {
        const st = await sock.fetchStatus(jid);
        wa.about = st && st.status ? st.status : null;
        wa.aboutAt = st && st.setAt ? new Date(Number(st.setAt) * 1000) : null;
      } catch (_) { wa.about = null; }
    }
  } catch (e) {
    wa = { checked: false, error: e && e.message ? e.message : String(e) };
  }

  // Sumber opsional (jalan hanya kalau API key dipasang).
  const [g, nv] = await Promise.all([
    core.googleSearchNumber(p.e164),
    core.numverifyCheck(p.e164),
  ]);

  const lines = [];
  lines.push("🔍 *NETRA NOMOR*");
  lines.push("");
  lines.push(`• Nomor: ${p.intl}`);
  lines.push(`• Format E.164: ${p.e164}`);
  lines.push(`• Negara: ${p.region || "?"}`);
  lines.push(`• Tipe: ${p.type}`);
  lines.push(`• Operator: ${p.carrier || "tidak terdeteksi dari prefix"}`);
  lines.push(`• Valid: ✅ YA`);
  lines.push("");
  lines.push("📱 *WhatsApp*");
  if (!wa.checked) {
    lines.push(`• Cek WA gagal: ${wa.error || "tidak diketahui"}`);
  } else if (!wa.exists) {
    lines.push("• Terdaftar: ❌ TIDAK (nomor ini tidak ada di WhatsApp)");
  } else {
    lines.push("• Terdaftar: ✅ YA");
    lines.push(`• Foto profil: ${wa.pic ? "ada ✅" : "tidak ada / privat"}`);
    lines.push(`• Info: ${wa.about ? wa.about : "kosong / privat"}`);
  }
  lines.push("");
  lines.push("🌐 *Jejak di Web*");
  if (g.skipped) {
    lines.push(`• Dilewati: ${g.reason}`);
  } else if (g.error) {
    lines.push(`• Gagal: ${g.error}`);
  } else if (!g.items.length) {
    lines.push("• Tidak ada halaman publik yang menyebut nomor ini.");
  } else {
    lines.push(`• Ketemu ${g.count} halaman publik:`);
    for (const it of g.items) lines.push(`  - ${it.title}\n    ${it.link}`);
  }
  lines.push("");
  lines.push("📞 *Validasi Operator*");
  if (nv.skipped) {
    lines.push(`• Dilewati: ${nv.reason}`);
  } else if (nv.error) {
    lines.push(`• Gagal: ${nv.error}`);
  } else {
    lines.push(`• Valid: ${nv.valid ? "✅ YA" : "❌ TIDAK"}`);
    if (nv.country) lines.push(`• Negara: ${nv.country}`);
    if (nv.location) lines.push(`• Lokasi: ${nv.location}`);
    if (nv.carrier) lines.push(`• Operator: ${nv.carrier}`);
    if (nv.lineType) lines.push(`• Jenis: ${nv.lineType}`);
  }
  lines.push("");

  await sock.sendMessage(from, { text: lines.join("\n") }, { quoted: m });

  // Kirim foto profil WA kalau ada dan publik.
  if (wa.exists && wa.pic) {
    try {
      await sock.sendMessage(from, { image: { url: wa.pic }, caption: `Foto profil WhatsApp ${p.intl}` }, { quoted: m });
    } catch (_) { /* foto gagal dikirim, abaikan */ }
  }
}

async function runUser(ctx) {
  const sherlock = require("./sherlock");
  return await sherlock.execute(ctx);
}

async function runEmail({ sock, from, m, query }) {
  if (!core.isEmail(query)) {
    return await sock.sendMessage(from, { text: "⚠️ Format email tidak valid." }, { quoted: m });
  }
  const em = await core.checkEmail(query);
  const ig = await core.checkInstagramExists(query);

  const lines = [];
  lines.push("🔍 *NETRA EMAIL*");
  lines.push("");
  lines.push(`• Email: ${query}`);
  lines.push(`• Format: ✅ valid`);
  lines.push(`• Domain: ${em.domain}`);
  lines.push(`• MX record: ${em.mxOk ? "✅ ada (" + em.mx.slice(0, 3).join(", ") + ")" : "❌ tidak ada"}`);
  if (!em.mxOk && em.mxError) lines.push(`  ${em.mxError}`);
  lines.push("");
  lines.push("📸 *Instagram*");
  if (!ig.ok) lines.push(`• Cek gagal: ${ig.error}`);
  else lines.push(`• Akun dengan email ini: ${ig.exists ? "✅ ADA" : "❌ TIDAK ADA"}`);

  return await sock.sendMessage(from, { text: lines.join("\n") }, { quoted: m });
}

async function runIP({ sock, from, m, query }) {
  const r = await core.checkIP(query);
  if (!r.ok) {
    return await sock.sendMessage(from, { text: "⚠️ " + r.error }, { quoted: m });
  }
  const d = r.data;
  const lines = [];
  lines.push("🔍 *NETRA IP*");
  lines.push("");
  lines.push(`• IP: ${d.query}`);
  lines.push(`• Negara: ${d.country || "?"} (${d.countryCode || "?"})`);
  lines.push(`• Wilayah: ${[d.regionName, d.city].filter(Boolean).join(", ") || "?"}`);
  lines.push(`• Kode pos: ${d.zip || "?"}`);
  lines.push(`• Zona waktu: ${d.timezone || "?"}`);
  lines.push(`• Koordinat: ${d.lat}, ${d.lon}`);
  lines.push(`• Peta: https://maps.google.com/?q=${d.lat},${d.lon}`);
  lines.push(`• ISP: ${d.isp || "?"}`);
  lines.push(`• Organisasi: ${d.org || "?"}`);
  lines.push(`• AS: ${d.as || "?"}`);
  lines.push(`• Seluler: ${d.mobile ? "Ya" : "Tidak"}`);
  lines.push(`• Proxy/VPN: ${d.proxy ? "⚠️ Ya" : "Tidak"}`);
  lines.push(`• Hosting / datacenter: ${d.hosting ? "⚠️ Ya" : "Tidak"}`);
  lines.push("");
  if (d.proxy || d.hosting) lines.push("_Catatan: IP ini proxy/VPN/datacenter, lokasinya lokasi server, bukan lokasi orang._");

  return await sock.sendMessage(from, { text: lines.join("\n") }, { quoted: m });
}
