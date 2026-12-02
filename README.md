# 🚀 Nexus WhatsApp Bot (Overpowered & Ultra Fast)

WhatsApp Bot modern berbasis `@whiskeysockets/baileys` dengan fitur **Pairing Code** (tanpa perlu scan QR dari kamera), arsitektur modular, dan integrasi jadwal perkuliahan lengkap untuk kelas **2IA13**, **2IA14**, dan **2IA15** (Semester Ganjil PTA 2026/2027).

---

## 📱 Konfigurasi Bot
- **Nomor Bot:** `0895322998302` (`62895322998302`)
- **Prefix:** `.` (titik)
- **Shortcut Menu:** Cukup ketik `.` (titik saja) atau `.menu`

---

## ⚡ Fitur Unggulan
1. **Pairing Code WhatsApp Otomatis**
   - Tidak perlu repot scan QR code menggunakan kamera HP lain.
   - Bot otomatis merequest 8-digit Pairing Code langsung di terminal console.
2. **Multi-Class Schedule Engine**
   - Database lengkap perkuliahan **2IA13**, **2IA14**, dan **2IA15**.
   - Mendukung filter hari: `.jadwal 2ia13 senin`, `.jadwal 2ia14 rabu`, dll.
   - Filter cerdas berbasis waktu: `.jadwal 2ia13 hari ini`, `.jadwal 2ia15 besok`.
   - Konversi shift jam perkuliahan Gunadarma (Shift 1 s/d 10).
3. **Sistem Performa & Monitoring**
   - Response speed check (`.ping`), RAM usage, platform system info.
   - Auto-reconnect jika koneksi internet terputus secara tidak terduga.

---

## 🛠️ Cara Menjalankan Bot

1. Buka Terminal / PowerShell di folder proyek:
   ```bash
   cd c:\BOTWATSAP
   ```
2. Jalankan bot:
   ```bash
   npm start
   ```
3. Terminal akan menampilkan **Pairing Code** 8-digit:
   ```text
   KODE: >>> ABCD-1234 <<<
   ```
4. Buka WhatsApp di HP Anda (`0895322998302`):
   - Masuk ke **Setelan / Settings** > **Perangkat Tertaut (Linked Devices)**.
   - Tekan **Tautkan Perangkat (Link a Device)**.
   - Pilih opsi **"Tautkan dengan nomor telepon saja" (Link with phone number instead)**.
   - Masukkan kode 8 digit yang muncul di terminal.
5. Selesai! Bot akan tersambung (`ONLINE & READY 🟢`).

---

## 📋 Daftar Perintah (Commands)

| Perintah | Deskripsi |
| :--- | :--- |
| `.` atau `.menu` | Menampilkan menu interaktif utama |
| `.jadwal` | Menampilkan panduan dan pilihan kelas |
| `.jadwal sekarang` / `.sekarang` | Menampilkan mata kuliah yang sedang berlangsung jam ini & matkul berikutnya |
| `.notif` | Status auto-notifikasi (Auto ON di semua grup: H-30m, H-15m, & saat mulai kuliah) |
| `.notif kelas <kelas>` | Menyetel fokus kelas khusus untuk grup tersebut (contoh: `.notif kelas 2ia13`) |
| `.notif off` | Membisukan notifikasi otomatis di grup tersebut |
| `.jadwal bigdata` | Detail status mingguan Moda Hands-On (DGX A-100) vs Self Study (V-Class) |
| `.jadwal 2ia13` | Menampilkan jadwal lengkap kelas 2IA13 |
| `.jadwal 2ia14` | Menampilkan jadwal lengkap kelas 2IA14 |
| `.jadwal 2ia15` | Menampilkan jadwal lengkap kelas 2IA15 |
| `.jadwal <kelas> <hari>` | Filter jadwal hari tertentu (contoh: `.jadwal 2ia13 senin`) |
| `.jadwal <kelas> hari ini` | Filter otomatis jadwal matkul hari ini |
| `.jadwal <kelas> besok` | Filter otomatis jadwal matkul besok |
| `.jadwal jam` | Menampilkan tabel konversi jam shift kuliah (1 - 10) |
| `.link` / `.links` | Menampilkan kumpulan link resmi website Gunadarma & grup WA |
| `.link grup` | Link undangan bergabung ke grup WhatsApp |
| `.tempmail` | Buat email baru + password super kuat / cek status aktif |
| `.tempmail new` | Generate alamat email sementara baru + password super kuat |
| `.tempmail pass` | Generate password super kuat baru untuk akun aktif |
| `.tempmail inbox` | Cek pesan & kode OTP masuk di kotak masuk |
| `.tempmail read <nomor/id>` | Baca detail isi pesan & OTP (contoh: `.tempmail read 1`) |
| `.tempmail delete` | Hapus sesi email sementara aktif |
| `.pw [panjang]` / `.password` | Generator password super kuat CSPRNG (12-64 karakter) |
| `.tagall <pesan>` | *(Khusus Grup)* Mention seluruh anggota grup dengan pesan pengumuman |
| `.infogrup` | *(Khusus Grup)* Menampilkan detail anggota, admin, & status bot |
| `.lagu` / `.play` | Memutar lagu tema Claryn (`yapping.mp3`) |
| `.pushkontak <pesan>` | *(Khusus Owner)* Broadcast pesan ke seluruh anggota grup WhatsApp |
| `.owner` | Menampilkan kontak kartu nama resmi pemilik bot Claryn |
| `.ping` | Menampilkan latency & penggunaan memori bot |

---

## 📂 Struktur Direktori

```text
c:\BOTWATSAP\
├── config.js               # Pengaturan bot (nama, prefix, nomor bot)
├── index.js                # Core runtime Baileys, auth & pairing code
├── package.json            # Dependensi proyek
├── src\
│   ├── commands\           # Modular command handlers
│   │   ├── menu.js         # Command . dan .menu
│   │   ├── jadwal.js       # Command .jadwal, filter kelas & hari
│   │   └── ping.js         # Command .ping dan system stats
│   ├── database\
│   │   └── jadwalData.json # Database jadwal 2IA13, 2IA14, 2IA15
│   ├── handlers\
│   │   └── messageHandler.js # Router pesan & command loader
│   └── utils\
│       └── timeHelper.js   # Helper waktu WIB & format tanggal
└── session\                # Kredensial autentikasi WhatsApp (auto-generate)
```
