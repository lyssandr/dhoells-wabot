# botwa-rust-poc

Uji coba porting [dhoells-wabot](https://github.com/rsvmusabb/dhoells-wabot)
(CLARYN, bot WhatsApp Baileys) ke Rust. Bukan pengganti bot utama, ini
bukti jalan untuk sebagian command sebelum keputusan migrasi penuh.
Dibangun 14 Desember 2026: empat agen memporting empat kelompok command
secara paralel, lalu digabung dan dites bersama.

## Yang sudah diporting dan terhubung

Teks balasan disamakan kata per kata dengan versi JavaScript:

- Inti: `.ping`, `.koin`, `.klaim`, `.topkoin` (beserta alias)
- Game kasino: `.dadu`, `.slot`, `.rolet`, `.kasino`, plus `.rps`
  (dokumen RPS kuliah Gunadarma). Odds, payout, dan teks sama persis,
  termasuk quirk slot yang hanya menghitung pasangan reel 1-2.
- Menu dan info: `.menu`, `.owner`, `.badge`, `.link`
- Media: `.sticker`, `.autostiker`, `.togif`, `.gambar`
  (logika, validasi, EXIF stiker, dan konversi ffmpeg sudah porting;
  unduh media dari pesan yang di-quote menyusul setelah tes pairing)
- Grup dan utilitas: `.group` (hidetag/tagall/infogrup), `.notif`,
  `.password`, `.sherlock`

Ekonomi koin diporting dari `casinoBank.js` dengan semantik yang sama:
saldo awal 1.000, klaim +1.000, cooldown 24 jam (1 jam kalau saldo di
bawah 100), taruhan 10 sampai 5.000. Penyimpanannya SQLite WAL, bukan
file JSON seperti versi JS. Hasil game diterapkan atomik sebelum kartu
hasil dikirim, sama seperti urutan di JS.

## Stack

- [whatsapp-rust](https://github.com/oxidezap/whatsapp-rust) 0.8 untuk
  protokol WhatsApp Web (pengganti Baileys), sesi tersimpan di SQLite.
- rusqlite untuk ekonomi koin dan pengaturan notif.
- chrono-tz untuk jam WIB, ureq untuk unduhan HTTP, serde untuk state JSON.
- ffmpeg (subprocess) untuk konversi stiker dan GIF, alat yang sama
  yang dipakai versi JS lewat sharp.

## Jalanin

```bash
cargo run --release
```

QR pairing tercetak di terminal, scan dari WhatsApp, Perangkat tertaut.
Data sesi, koin, dan state ada di folder `data/`.

Env yang dikenal: `BOTWA_DATA_DIR`, `BOTWA_OWNER_JID` (boleh beberapa,
pisah koma), `BOTWA_OWNER_NAME`, `BOTWA_OWNER_LID`,
`BOTWA_SHERLOCK_SCRIPT`. Kontak owner hanya dari env, tidak ada nomor
yang ditanam di kode.

## Tes

```bash
cargo test
```

77 tes: semantik bank koin, payout game, teks balasan, parsing command
dan alias, EXIF stiker, aturan hook autostiker, gerbang owner/admin,
alur notif, generator password, parsing output sherlock.

## Yang belum setara

- Tombol interaktif dan kartu rich HTML: datanya sudah diporting persis,
  pengirimannya belum terbukti di whatsapp-rust, jadi yang dikirim jalur
  teks fallback yang di JS pun dipakai saat kartu gagal.
- Unduh media dari pesan yang di-quote (sticker/togif/gambar dari foto
  balasan) dan layanan gambar Gemini: logika dan teksnya sudah porting,
  jalur live-nya menyusul setelah tes pairing.
- `linksData.json` tidak ada di repo upstream (data hanya di VPS), jadi
  `.link` membaca `data/linksData.json` kalau disediakan.
- PDF RPS (`MATKUL/RPS/`) tidak ikut di repo ini; `.rps` menampilkan
  daftar dan teks tidak-ditemukan sampai file-nya disediakan.
- Command yang belum diporting: jadwal, tempmail, uno, claryn, play2,
  dl, lagu, netra, peek, gelas, vn, edit, jernih, stikergerak,
  stikersuara, pushkontak, palee, dhox, rch, autostiker hook pasif.
