# Panduan Deploy & Penggunaan — Sistem Posyandu Terintegrasi v2

Dikembangkan oleh **Kharizal A (Tegal)**. Aplikasi web ringan *mobile-first* dengan dukungan PWA, Dark Mode (default) + Light Mode, sinkronisasi *multi-perangkat* ke **Google Sheets (`Database Sistem Posyandu v2`)** via **Google Apps Script**.

## Isi Paket File

| File | Fungsi |
| :--- | :--- |
| `Code.gs` | Backend API Google Apps Script (sesuai persis dengan header `posyandu`, `peserta`, `kunjungan`) |
| `index.html` | Halaman utama aplikasi (modular) |
| `styles.css` | Tampilan responsif Dark/Light mode + CSS cetak laporan |
| `config.js` | Pengaturan default URL API & versi aplikasi |
| `app.js` | Logika lengkap 4 perangkat, Rekap CSV/Print, offline queue, PIN & Panduan |
| `manifest.json` | Manifest PWA agar dapat di-install ke layar utama Android |
| `sw.js` | Service Worker cache aset statis agar cepat & tahan sinyal lemah |
| `icon.svg`, `icon-192.png`, `icon-512.png` | Ikon aplikasi PWA |
| `Sistem_Posyandu_v2_SingleFile.html` | Versi **1 file mandiri** (bisa dibuka langsung di browser atau ditempel ke Apps Script sebagai `Index.html`) |

---

## Opsi A: Jalankan Online via GitHub Pages + Google Sheets (Direkomendasikan)

### Langkah 1 — Deploy Backend `Code.gs`
1. Buka Google Sheet **`Database Sistem Posyandu v2`**.
2. Klik **Extensions (Ekstensi) → Apps Script**.
3. Hapus kode bawaan di `Code.gs`, salin-tempel seluruh isi file `Code.gs` dari paket ini, lalu klik **Save (Ctrl+S)**.
4. Pilih fungsi `setupDatabase` di toolbar atas lalu klik **Run** (aman — tidak akan menghapus/menimpa data yang sudah ada, hanya membuat tab/header jika belum ada). Berikan izin (*Review permissions → Allow*).
5. Klik **Deploy → New deployment**.
6. Pilih tipe **Web app**:
   - **Execute as**: `Me`
   - **Who has access**: `Anyone` *(atau sesuai kebijakan akses)*
7. Klik **Deploy**, lalu salin **Web app URL** (berakhiran `/exec`).

> **Catatan penting:** Jika Anda punya URL Apps Script lama (misalnya deployment Oktober 2026), jangan gunakan URL lama tersebut untuk v2 karena skema kolom v2 (`Database Sistem Posyandu v2`) berbeda. Gunakan URL deployment **baru** dari spreadsheet v2.

### Langkah 2 — Upload Frontend ke GitHub Pages
1. Ekstrak `Sistem_Posyandu_v2_Final.zip`.
2. (Opsional) Buka `config.js` lalu isi `DEFAULT_API_URL` dengan URL Web App `/exec` dari Langkah 1 agar semua petugas otomatis terhubung.
3. Upload semua file (`index.html`, `styles.css`, `config.js`, `app.js`, `manifest.json`, `sw.js`, `icon.svg`, `icon-192.png`, `icon-512.png`) ke *root* repository GitHub Anda.
4. Di GitHub: **Settings → Pages → Deploy from a branch → `main` / `/ (root)` → Save**.
5. Buka alamat GitHub Pages Anda. Jika belum mengisi `config.js`, buka menu **Pengaturan & Panduan** (PIN default: **`224466`**), tempel URL Web App `/exec`, klik **Tes Koneksi**, lalu **Simpan & Muat Data**.

### Tip Cepat Bagi Petugas
Bagikan tautan langsung agar perangkat petugas langsung terhubung tanpa mengetik URL API:
`https://<username>.github.io/<nama-repo>/?api=https://script.google.com/macros/s/<ID_DEPLOYMENT>/exec`

---

## Opsi B: Jalankan All-in-One Langsung di Google Apps Script (Tanpa GitHub)
1. Di editor Apps Script yang sama pada **`Database Sistem Posyandu v2`**, pastikan `Code.gs` sudah tersimpan.
2. Klik tombol **+** di samping *Files* → pilih **HTML** → beri nama **`Index`** (huruf `I` besar, tanpa `.html`).
3. Hapus isi default, lalu salin-tempel seluruh isi **`Sistem_Posyandu_v2_SingleFile.html`**.
4. Simpan dan klik **Deploy → New deployment → Web app** (`Execute as: Me`, `Who has access: Anyone`).
5. Buka URL `/exec` tersebut langsung di HP/Laptop/TV — aplikasi otomatis terhubung via `google.script.run` tanpa CORS!

---

## Alur Kerja 4 Perangkat
1. **Meja Pendaftaran (`Daftar`)**: Cari peserta lama → 1 klik masuk antrean, atau input peserta baru → otomatis dapat `PST-xxxx` & Nomor Antrean `01, 02, ...` (`MENUNGGU_NON_NAKES`).
2. **Meja Pengukuran (`Non-Nakes`)**: Pilih antrean → input BB, TB (IMT otomatis dihitung), LK, LiLA, LP, catatan → simpan (`MENUNGGU_NAKES`).
3. **Meja Kesehatan (`Nakes`)**: Pilih antrean (ringkasan Non-Nakes & tombol riwayat langsung tampil) → input Tensi, Gula Darah, Keluhan, Tindakan, Rujukan, Catatan → simpan (`SELESAI`).
4. **Layar Ruang Tunggu (`Monitor`)**: Tampilkan di tablet/TV dengan auto-refresh, mode layar penuh, privasi nama opsional, dan suara panggilan (`id-ID`).
5. **Rekap & Laporan (`Rekap`)**: Filter rentang tanggal & Posyandu, lihat statistik, ekspor ke **CSV (siap buka di Excel)**, atau **Cetak**.

---

## Catatan Keamanan
- PIN default **`224466`** melindungi menu Pengaturan, Kelola Posyandu, Inisialisasi DB, dan Panduan di sisi operasional aplikasi (dan terverifikasi ke `Code.gs` saat mode Live API).
- Proteksi utama data tetap berada pada pengaturan berbagi (*Sharing*) Google Sheet **`Database Sistem Posyandu v2`** dan opsi akses deployment Apps Script Anda. Ganti PIN admin setelahdeploy pertama melalui menu **Pengaturan**.
