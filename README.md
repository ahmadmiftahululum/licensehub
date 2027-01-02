# License Hub

Dashboard terpusat untuk mengelola aplikasi, pelanggan, dan lisensi bertanda tangan HMAC-SHA256.

## Persyaratan

- Node.js 20 atau lebih baru
- npm

## Menjalankan aplikasi

```sh
npm install
cp .env.example .env
```

Isi `ADMIN_USERNAME`, `ADMIN_PASSWORD`, dan `SESSION_SECRET` dalam `.env`. Gunakan password admin yang kuat dan secret sesi acak minimal 32 karakter. Kemudian jalankan:

```sh
npm start
```

Buka `http://localhost:4000`. Dashboard memakai port `4000` secara default agar tidak berbenturan dengan aplikasi Electron di port `3000`. Port dapat diubah melalui `PORT` di `.env`. Database SQLite `central_licenses.db` dibuat otomatis pada direktori kerja saat aplikasi dijalankan. Untuk lokasi lain, atur `DATABASE_PATH`.

Untuk pengembangan, gunakan `npm run dev`.

Untuk pemeriksaan sebelum deploy, jalankan:

```sh
npm run check
```

Untuk menjalankan dengan Docker:

```sh
docker build -t license-hub .
docker run --rm -p 4000:4000 \
  -e ADMIN_USERNAME=admin \
  -e ADMIN_PASSWORD='<password-kuat>' \
  -e SESSION_SECRET='<secret-minimal-32-karakter>' \
  -e DATABASE_PATH=/data/central_licenses.db \
  -v license-hub-data:/data \
  license-hub
```

## Deploy di Vercel

Program ini sudah disiapkan untuk Express serverless pada Vercel dan PostgreSQL managed.

1. Buat database PostgreSQL managed (direkomendasikan Neon).
2. Simpan `DATABASE_URL` pada environment Vercel sebagai secret.
3. Tambahkan environment variables berikut:

   ```env
   NODE_ENV=production
   DATABASE_URL=postgresql://...
   ADMIN_USERNAME=<username-admin>
   ADMIN_PASSWORD=<password-admin-kuat>
   SESSION_SECRET=<secret-acak-minimal-32-karakter>
   ```

4. Import repository pada Vercel dan pilih branch `feat/vercel`.
5. Jangan mengatur `DATABASE_PATH`; konfigurasi SQLite lama tidak dipakai.
6. Jika data Railway perlu dipertahankan, jalankan migrasi dari salinan SQLite ke PostgreSQL:

   ```sh
   DATABASE_URL='<postgres-url-neon>' SQLITE_PATH='/path/ke/central_licenses.db' npm run migrate:postgres
   ```

   Database PostgreSQL tujuan harus kosong. Script membuat schema, menyalin aplikasi, pelanggan, lisensi, dan urutan ID.
7. Deploy, lalu uji login, sesi, CRUD lisensi, dan endpoint `/api/v1/verify`.

Catatan: Vercel tidak menyediakan filesystem persistent untuk SQLite. Semua data dan sesi admin sekarang disimpan di PostgreSQL.

## Deploy lama di Railway

Railway dapat menjalankan dashboard ini tanpa migrasi database, dengan SQLite pada persistent volume. Karena SQLite hanya aman untuk satu instance aplikasi, atur service agar berjalan dengan satu replica.

1. Push project ke repository GitHub, lalu buat project Railway dari repository tersebut. Pastikan `.env` dan `central_licenses.db` tidak ikut di-commit; keduanya sudah tercantum di `.gitignore`.
2. Sebelum deploy pertama, tambahkan Volume ke service dan mount pada `/data`.
3. Tambahkan environment variables berikut di pengaturan service:

   ```env
   NODE_ENV=production
   DATABASE_PATH=/data/central_licenses.db
   ADMIN_USERNAME=<username-admin>
   ADMIN_PASSWORD=<password-admin-kuat>
   SESSION_SECRET=<secret-acak-minimal-32-karakter>
   ```

   Railway menyediakan `PORT` secara otomatis; jangan mengaturnya ke port tetap. Perintah start menggunakan `npm start`.
4. Deploy service, lalu buat domain publik melalui pengaturan Networking Railway. Gunakan URL HTTPS tersebut untuk membuka dashboard dan sebagai origin API bagi aplikasi client.
5. Uji login dan verifikasi lisensi, lalu atur backup untuk persistent volume secara berkala.

Volume harus terpasang sebelum dashboard mulai menyimpan data. File `central_licenses.db` lokal tidak otomatis ikut ter-deploy karena diabaikan Git; jika berisi data lisensi yang ingin dipertahankan, data perlu dipindahkan ke volume Railway secara terpisah sebelum aplikasi mulai dipakai.

Server mempercayai satu reverse proxy saat `NODE_ENV=production`, agar cookie sesi Secure dan pembacaan alamat IP untuk rate limit bekerja di balik HTTPS Railway.

## Alur menambahkan proyek baru

License Hub dapat mengelola lisensi untuk banyak proyek. Dashboard dan database pusat dijalankan satu kali; setiap proyek didaftarkan sebagai aplikasi terpisah dan semua license key tetap dibuat dari menu **Lisensi Pelanggan**.

### 1. Daftarkan aplikasi

1. Masuk ke dashboard License Hub.
2. Buka **Daftar Aplikasi** lalu pilih **Tambah Aplikasi**.
3. Isi nama aplikasi dan kode unik, misalnya `INVENTORY_APP` atau `REPORTING_DESKTOP`. Kode hanya boleh berisi huruf, angka, dan garis bawah; gunakan kode yang sama persis pada proyek client.
4. Simpan. Jangan menonaktifkan aplikasi lama saat menambahkan aplikasi baru.
5. Catat kode aplikasi. Jika proyek perlu menandatangani atau memverifikasi key secara lokal di backend tepercaya, gunakan **Salin Config / Env** dan simpan `APP_SECRET` sebagai secret server. Jangan masukkan secret ke frontend, executable desktop, atau repository.

### 2. Integrasikan proyek client

Tampilkan Machine ID perangkat pada layar aktivasi proyek. Saat pengguna memasukkan license key, kirim permintaan dari backend aplikasi ke endpoint verifikasi dashboard:

```http
POST https://<alamat-dashboard>/api/v1/verify
Content-Type: application/json

{
  "app_code": "INVENTORY_APP",
  "machine_id": "MPP-DEVICE-ID",
  "license_key": "<license-key>"
}
```

Terima aktivasi hanya jika respons `valid` bernilai `true` dan `app_code` serta `machine_id` cocok dengan proyek dan perangkat tersebut. Gunakan `expires_at` untuk menampilkan masa berlaku. Verifikasi lagi saat aplikasi dimulai dan secara berkala agar perpanjangan, kedaluwarsa, pencabutan, atau penonaktifan aplikasi diterapkan. Simpan license key di penyimpanan lokal yang sesuai untuk aplikasi; jangan pernah menanamkan `APP_SECRET` di client yang didistribusikan.

### 3. Terbitkan license key untuk pelanggan

1. Di dashboard, buka **Lisensi Pelanggan** lalu pilih **Generate Lisensi**.
2. Pilih aplikasi yang baru didaftarkan.
3. Pilih pelanggan yang sudah ada atau tambahkan pelanggan baru.
4. Masukkan Machine ID yang ditampilkan proyek client. Nilainya harus sama persis.
5. Pilih paket dan masa berlaku, lalu buat license key.
6. Salin key yang dihasilkan dan kirim kepada pelanggan. Key terikat pada aplikasi dan Machine ID tersebut; buat key terpisah untuk aplikasi atau perangkat lain.
7. Pelanggan memasukkan key di proyek client. Client memverifikasikannya ke dashboard menggunakan request pada langkah 2.

### 4. Perpanjang atau cabut lisensi

- **Edit:** pilih **Edit** untuk memperbarui aplikasi, pelanggan, Machine ID, paket, masa berlaku custom, batas perangkat, atau catatan. Perubahan menerbitkan key baru; kirim key baru kepada pelanggan karena key sebelumnya tidak berlaku.
- **Perpanjang:** pilih lisensi di dashboard lalu **Renew**. Sampaikan key baru kepada pelanggan; key sebelumnya tidak berlaku lagi.
- **Cabut:** pilih **Cabut**. Verifikasi berikutnya akan menolak lisensi tersebut.
- **Hapus:** pilih **Hapus** untuk menghapus catatan lisensi secara permanen. Key yang dihapus langsung gagal diverifikasi dan tidak bisa dipulihkan.
- **Ganti perangkat:** terbitkan lisensi baru menggunakan Machine ID perangkat pengganti.
- **Nonaktifkan aplikasi:** ubah status aplikasi menjadi nonaktif untuk menolak verifikasi seluruh lisensi aplikasi itu.

Saat mengedit lisensi, server menerbitkan ulang key bertanda tangan. Perubahan data menginvalidasi key lama; salin key baru dari dialog hasil edit dan kirimkan kepada pelanggan.

### Konfigurasi setiap proyek

Setiap client perlu mengetahui alamat dashboard dan kode aplikasinya sendiri, misalnya:

```env
LICENSE_DASHBOARD_URL=https://<domain-railway>
LICENSE_APP_CODE=INVENTORY_APP
```

Untuk produksi, gunakan origin dashboard HTTPS tanpa path `/api/v1/verify`. Untuk uji lokal, gunakan `http://localhost:4000`; endpoint HTTP hanya diizinkan melalui `localhost`. Kode client perlu mengirim `app_code`, `machine_id`, dan `license_key` ke endpoint verifikasi dan hanya mengaktifkan lisensi jika `valid` bernilai `true` serta `app_code` dan `machine_id` pada respons cocok. Simpan konfigurasi URL dan kode aplikasi di backend client jika memungkinkan; jangan pernah memasukkan `APP_SECRET` ke aplikasi yang didistribusikan. Database dan server License Hub tetap menjadi sumber penerbitan serta status lisensi bagi semua proyek.

## Alur verifikasi license key

License key berbentuk `<base64url-payload>.<base64url-hmac-sha256>`. Signature dihitung atas string payload base64url menggunakan `app_secret` dari aplikasi bersangkutan. Payload memuat `app_code`, `machine_id`, `client_name`, `plan_type`, `issued_at`, dan `expires_at`.

Endpoint publik:

```http
POST /api/v1/verify
Content-Type: application/json

{
  "app_code": "PHARMACY_LABEL",
  "machine_id": "HW-XXXX-XXXX-XXXX",
  "license_key": "..."
}
```

Respons lisensi valid memuat `{ "valid": true, "app_code": "...", "machine_id": "...", "expires_at": "..." }`. Respons tidak valid memakai `valid: false` dan `reason` yang menjelaskan penyebabnya. Endpoint membatasi permintaan ke 60 per menit per alamat IP.

Jangan menyertakan `APP_SECRET` di aplikasi browser atau membagikannya ke pengguna akhir. Verifikasi signature sebaiknya dilakukan di backend aplikasi client yang memiliki secret.

## Keamanan operasional

- Login memakai sesi admin tersimpan di SQLite, cookie `HttpOnly` dan `SameSite=Strict`, pemeriksaan CSRF, dan header keamanan.
- Aktifkan `NODE_ENV=production` saat melayani HTTPS agar cookie sesi menggunakan atribut `Secure`.
- Buat backup database secara teratur. Tabel sesi admin disimpan di database yang sama.
