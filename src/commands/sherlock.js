const { spawn } = require("child_process");
const path = require("path");
const config = require("../../config");

// Sherlock OSINT — lacak username di 400+ situs (owner only).
// Dijalankan async di background (scan penuh ~2-4 menit); hasil
// dikirim otomatis ke chat yang sama saat selesai.
const SHERLOCK_SCRIPT = "/home/agentuser/sherlock-tool/sherlock.sh";
const MAX_MS = 6 * 60 * 1000; // 6 menit, lalu kill

module.exports = {
  name: "sherlock",
  aliases: ["osint", "lacak", "cekusername"],
  description: "Lacak username di 400+ situs via Sherlock (owner only, hasil dikirim otomatis)",
  execute: async ({ sock, from, m, text, isOwner, args }) => {
    if (!isOwner) {
      return await sock.sendMessage(
        from,
        { text: "⚠️ *Sherlock khusus owner ya, kak.*" },
        { quoted: m }
      );
    }

    const username = String((args && args[0]) || (text || "").trim().split(/\s+/)[0] || "").trim();
    if (!username) {
      return await sock.sendMessage(
        from,
        { text: `🔍 *SHERLOCK OSINT*\n\nPakai: \`${config.prefix}sherlock <username>\`\nContoh: \`${config.prefix}sherlock endangadianto\`\n\nScan 400+ situs, bisa 2-4 menit. Hasil dikirim otomatis ke chat ini.` },
        { quoted: m }
      );
    }
    if (!/^[A-Za-z0-9._-]{1,40}$/.test(username)) {
      return await sock.sendMessage(
        from,
        { text: "⚠️ Username tidak valid. Pakai huruf, angka, titik, underscore, atau strip saja (maks 40 karakter)." },
        { quoted: m }
      );
    }

    await sock.sendMessage(
      from,
      { text: `🔍 *Sherlock mulai mencari "${username}"...*\n\nScan 400+ situs, bisa 2-4 menit. Hasilnya dikirim otomatis ke chat ini, Mas. Jangan kirim perintah lain dulu ya.` },
      { quoted: m }
    );

    // Jalankan async — jangan block handler bot.
    const child = spawn("bash", [SHERLOCK_SCRIPT, "--print-found", "--timeout", "15", username], {
      cwd: "/home/agentuser/sherlock-tool",
      timeout: MAX_MS,
      maxBuffer: 10 * 1024 * 1024
    });

    let out = "";
    let errOut = "";
    child.stdout.on("data", (d) => { out += d.toString(); });
    child.stderr.on("data", (d) => { errOut += d.toString(); });

    const finish = async (timedOut) => {
      try {
        // Ambil baris hasil: "[+] NamaSitus: https://..." (abaikan baris update-check)
        const found = [];
        for (const line of out.split("\n")) {
          const t = line.trim();
          if (!t.startsWith("[+]")) continue;
          const body = t.slice(3).trim();
          if (!body) continue;
          found.push(body);
        }
        // Deduplikasi (Sherlock kadang mengulang baris)
        const uniq = [...new Set(found)];

        if (timedOut) {
          await sock.sendMessage(from, {
            text: `⏱️ *Sherlock "${username}" timeout (>6 menit).*\n\nSebagian hasil yang sempat ketemu (${uniq.length}):\n${uniq.length ? uniq.map((s) => "• " + s).join("\n") : "(belum ada)"}\n\nCoba lagi nanti ya, Mas.`
          });
          return;
        }

        if (uniq.length === 0) {
          await sock.sendMessage(from, {
            text: `🔍 *Sherlock "${username}" — tidak ditemukan di situs manapun.*\n\nCatatan: Sherlock kadang melewatkan akun yang sebenarnya ada (mis. Instagram pernah terlewat padahal akunnya ada). Tidak ketemu di sini bukan bukti akunnya tidak ada.`
          });
          return;
        }

        // WhatsApp batas ~65 ribu karakter; potong aman di 60 ribu.
        let body = uniq.map((s) => "• " + s).join("\n");
        if (body.length > 60000) body = body.slice(0, 60000) + "\n…(dipotong)";
        await sock.sendMessage(from, {
          text: `🔍 *Sherlock "${username}" — ketemu di ${uniq.length} situs:*\n\n${body}\n\nCatatan: Sherlock kadang melewatkan akun yang sebenarnya ada. Cek manual situs besar bila perlu.`
        });
      } catch (e) {
        console.error("Gagal kirim hasil Sherlock:", e.message);
        try {
          await sock.sendMessage(from, { text: `⚠️ Sherlock "${username}" selesai tapi gagal kirim hasil: ${e.message}` });
        } catch {}
      }
    };

    let done = false;
    child.on("error", async (e) => {
      if (done) return;
      done = true;
      await sock.sendMessage(from, { text: `⚠️ Sherlock gagal jalan: ${e.message}` });
    });
    child.on("close", async (code) => {
      if (done) return;
      done = true;
      if (code !== 0 && !out.includes("[+]")) {
        const tail = (errOut || out).trim().split("\n").slice(-3).join(" | ");
        await sock.sendMessage(from, { text: `⚠️ Sherlock "${username}" error (exit ${code}).\n${tail ? "Detail: " + tail : ""}` });
        return;
      }
      await finish(false);
    });
    // Timeout pengaman (spawn timeout kadang tidak kill bash wrapper)
    setTimeout(() => {
      if (done) return;
      done = true;
      try { child.kill("SIGTERM"); } catch {}
      finish(true);
    }, MAX_MS + 5000);
  }
};
