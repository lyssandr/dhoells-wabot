const fs = require("fs");
const path = require("path");
const config = require("../../config");

const SETTINGS_FILE = path.join(__dirname, "notifSettings.json");

function loadSettings() {
  if (!fs.existsSync(SETTINGS_FILE)) {
    // Inisialisasi awal default dengan nomor bot/owner
    const defaultData = {
      globalEnabled: true,
      targets: {
        [`${config.ownerNumber}@s.whatsapp.net`]: {
          jid: `${config.ownerNumber}@s.whatsapp.net`,
          className: "2IA13",
          enabled: true,
          isGroup: false,
          name: "Owner / Pribadi"
        }
      }
    };
    saveSettings(defaultData);
    return defaultData;
  }

  try {
    const raw = fs.readFileSync(SETTINGS_FILE, "utf-8");
    return JSON.parse(raw);
  } catch (err) {
    console.error("Gagal membaca notifSettings.json, fallback ke default:", err);
    return { targets: {} };
  }
}

function saveSettings(data) {
  try {
    fs.writeFileSync(SETTINGS_FILE, JSON.stringify(data, null, 2), "utf-8");
  } catch (err) {
    console.error("Gagal menyimpan notifSettings.json:", err);
  }
}

function setTargetNotif(jid, className, name = "Chat", isGroup = false) {
  const data = loadSettings();
  data.targets[jid] = {
    jid,
    className: className.toUpperCase(),
    enabled: true,
    isGroup,
    name,
    updatedAt: new Date().toISOString()
  };
  saveSettings(data);
  return data.targets[jid];
}

function disableTargetNotif(jid) {
  const data = loadSettings();
  if (data.targets[jid]) {
    data.targets[jid].enabled = false;
  } else {
    // Grup yang belum pernah terdaftar: buat entri nonaktif supaya
    // mute benar-benar berlaku (sebelumnya diam-diam tidak berpengaruh).
    data.targets[jid] = {
      jid,
      className: "ALL",
      enabled: false,
      isGroup: String(jid).endsWith("@g.us"),
      name: "Chat",
      updatedAt: new Date().toISOString()
    };
  }
  saveSettings(data);
  return true;
}

// Saklar master auto-notif (2026-11-18, perintah owner).
// true = perilaku lama (kirim ke grup aktif); false = tidak ada grup
// yang dikirimi pengingat apa pun. Default true kalau field belum ada.
function isGlobalEnabled() {
  const data = loadSettings();
  return data.globalEnabled !== false;
}

function setGlobalEnabled(enabled) {
  const data = loadSettings();
  data.globalEnabled = Boolean(enabled);
  saveSettings(data);
  return data.globalEnabled;
}

function getTargetNotif(jid) {
  const data = loadSettings();
  return data.targets[jid] || null;
}

function getAllActiveTargets() {
  const data = loadSettings();
  return Object.values(data.targets).filter(t => t.enabled);
}

module.exports = {
  loadSettings,
  saveSettings,
  isGlobalEnabled,
  setGlobalEnabled,
  setTargetNotif,
  disableTargetNotif,
  getTargetNotif,
  getAllActiveTargets
};
