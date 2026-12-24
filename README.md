# WARUNG MADURA POS — versi Vercel

Aplikasi kasir dan stok multi-outlet. Bisa berjualan tanpa internet (PWA) dan bisa diinstal di HP maupun komputer.

- **Tampilan:** React PWA, disajikan Vercel sebagai situs statis
- **API:** Express, berjalan sebagai Vercel Function di `/api`
- **Database pusat:** PostgreSQL (disarankan Neon dari Vercel Marketplace, paket gratis cukup untuk mulai)

---

## Cara deploy (±15 menit, tanpa mengetik perintah)

### 1. Taruh kode di GitHub
1. Buat akun di github.com jika belum punya.
2. Klik **New repository**, beri nama `warung-madura-pos`, pilih **Private**, lalu **Create**.
3. Di halaman repo, klik **uploading an existing file**. Seret **semua isi** folder ini (bukan foldernya), lalu klik **Commit changes**.

### 2. Buat proyek di Vercel
1. Masuk ke vercel.com dengan akun GitHub.
2. Klik **Add New… → Project**, lalu **Import** repo `warung-madura-pos`.
3. Biarkan **Framework Preset** = *Other*. Semua pengaturan sudah ada di `vercel.json`.
4. **Jangan klik Deploy dulu.** Lanjut ke langkah 3.

### 3. Pasang database
1. Di proyek Vercel, buka tab **Storage → Create Database → Neon (Postgres)**.
2. Pilih region **Singapore**, lalu **Connect** ke proyek ini.
3. `DATABASE_URL` akan terisi otomatis.

### 4. Isi Environment Variables
Buka **Settings → Environment Variables**, lalu tambahkan:

| Nama | Isi |
|---|---|
| `JWT_SECRET` | Teks acak minimal 32 karakter (ketik asal panjang, simpan baik-baik) |
| `ADMIN_PASSWORD` | Kata sandi akun `admin` pertama (minimal 8 karakter) |
| `SEED_DEMO` | `1` untuk mengisi 3 outlet + 20 barang contoh, `0` untuk mulai kosong |

### 5. Deploy
Klik **Deploy** (atau **Deployments → Redeploy** jika sudah sempat ter-deploy).

Saat pertama dibuka, aplikasi otomatis membuat tabel database dan akun **admin**.

Buka alamat `https://<nama-proyek>.vercel.app`, lalu masuk dengan:
- **Nama pengguna:** `admin`
- **Kata sandi:** isi `ADMIN_PASSWORD` Anda

Langkah berikutnya:
- **Ganti kata sandi admin:** menu **Kelola → Pengguna**. `ADMIN_PASSWORD` hanya dipakai sekali, saat database masih kosong.
- **Tambah kasir dan admin outlet:** juga di **Kelola → Pengguna**.
- **Data contoh (jika `SEED_DEMO=1`):** ubah nama outlet dan barang sesuai warung Anda lewat menu Kelola dan Inventory.

### 6. Pasang di perangkat kasir
- Buka alamatnya di Chrome HP atau tablet kasir, lalu pilih **Tambahkan ke Layar Utama / Instal aplikasi**.
- Masuk **sekali saat ada internet**. Setelah itu perangkat bisa berjualan offline selama 30 hari.

> Tanpa GitHub: pasang Node.js, buka terminal di folder ini, jalankan `npx vercel`, lalu `npx vercel --prod`. Database dan Environment Variables tetap diatur seperti langkah 3–4.

---

## Jika ada masalah
- **"Database belum siap: Isi ADMIN_PASSWORD…"** → tambahkan variabel itu, lalu Redeploy.
- **"JWT_SECRET belum diisi…"** → sama: tambahkan, lalu Redeploy.
- **Tidak bisa masuk** → pastikan nama pengguna `admin` (huruf kecil) dan kata sandi sama persis dengan `ADMIN_PASSWORD` saat deploy pertama.
- **Log error** → Vercel → proyek → **Logs**.

## Cadangan data
Neon menyimpan riwayat database (bisa dipulihkan ke waktu tertentu, sesuai paket). Untuk salinan sendiri: Neon → **Backup & Restore**, atau `pg_dump "$DATABASE_URL" > cadangan.sql`.

## Pengujian (sudah dijalankan)
Lewat peniru routing Vercel (`tests/local-vercel.mjs`), dengan database PostgreSQL sungguhan:
- **Setup awal di database kosong:** tabel dan admin terbentuk sendiri, permintaan serentak tidak bentrok, start ulang tidak menggandakan data, dan pesan error jelas bila variabel belum diisi.
- **Tes API (8/8 lolos):** anti duplikasi, pemisahan outlet, stok tidak boleh negatif, transfer, koreksi stok dan kartu stok, hak akses, serta laporan.
- **Tes Chrome (19/19 lolos):** transaksi online dan offline, aplikasi ditutup lalu dibuka tanpa internet, sinkron otomatis, anti duplikasi, antrean yang ditolak, ekspor Excel dan PDF.

**Belum diuji:** deploy sungguhan di akun Vercel, karena perlu akun Anda. Lakukan uji coba di satu outlet dulu sebelum dipakai di semua outlet.

Jalankan ulang tes secara lokal (butuh PostgreSQL):
```bash
npm install && npm run build
export DATABASE_URL=postgres://... JWT_SECRET=rahasia-lokal-panjang ADMIN_PASSWORD=admin12345
npm run seed:demo && npm run local          # http://localhost:3000
npm run test:api && npm run test:e2e
```
