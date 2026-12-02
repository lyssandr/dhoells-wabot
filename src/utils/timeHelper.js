const moment = require("moment-timezone");
const config = require("../../config");

function getWIBTime() {
  return moment().tz(config.timezone);
}

function getFormattedTime() {
  const m = getWIBTime();
  return {
    hari: m.locale("id").format("dddd"),
    tanggal: m.locale("id").format("DD MMMM YYYY"),
    jam: m.format("HH:mm:ss"),
    rawDay: m.day() // 0 = Minggu, 1 = Senin, ...
  };
}

function formatUptime(uptimeSeconds) {
  const seconds = Math.floor(uptimeSeconds % 60);
  const minutes = Math.floor((uptimeSeconds / 60) % 60);
  const hours = Math.floor((uptimeSeconds / (60 * 60)) % 24);
  const days = Math.floor(uptimeSeconds / (60 * 60 * 24));

  const parts = [];
  // Satuan jelas (standar internasional): d = hari, j = jam,
  // m = menit, s = detik. Sebelumnya "h" dipakai untuk hari dan
  // "d" untuk detik sehingga "26h 7j 25m 45d" terbaca membingungkan.
  if (days > 0) parts.push(`${days}d`);
  if (hours > 0) parts.push(`${hours}j`);
  if (minutes > 0) parts.push(`${minutes}m`);
  parts.push(`${seconds}s`);

  return parts.join(" ");
}

function getHariIndoFromOffset(offsetDays = 0) {
  const m = getWIBTime().add(offsetDays, "days");
  const dayIndex = m.day();
  const namaHari = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jum'at", "Sabtu"];
  return {
    nama: namaHari[dayIndex],
    tanggalStr: m.locale("id").format("DD MMMM YYYY")
  };
}

module.exports = {
  getWIBTime,
  getFormattedTime,
  formatUptime,
  getHariIndoFromOffset
};
