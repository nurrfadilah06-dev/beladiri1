# SATRIA Martial Arts Club

Website club bela diri SATRIA lengkap dengan **panel superadmin** dan backend Node.js tanpa dependensi eksternal.

## Menjalankan

```bash
node server.js
# atau
npm start
```

Lalu buka **http://localhost:8080**.

> Butuh Node.js 18 atau lebih baru. Tidak perlu `npm install`.

## Akun admin

Saat pertama kali dijalankan, server membuat akun admin otomatis dan **mencetak username + password acak di terminal**. Simpan password itu, lalu ganti lewat menu **Akun Admin**.

Ingin menentukan sendiri? Set environment variable sebelum menjalankan pertama kali:

```powershell
$env:SATRIA_ADMIN_USER="superadmin"
$env:SATRIA_ADMIN_PASS="passwordku123"
node server.js
```

Cara masuk panel: link **Admin** di footer, URL `http://localhost:8080/#admin`, atau **Ctrl + Shift + A**.

## Fitur superadmin

- **Ringkasan** — statistik konten dan akses cepat
- **Profil Website** — nama brand, teks hero, statistik, tagline, alamat, WhatsApp, email, logo klub
- **Cabang Bela Diri** — CRUD cabang + lokasi latihan, foto, harga, pelatih, prestasi, syarat
- **Program, Pelatih, Jadwal, Testimoni, Agenda, FAQ, Prestasi** — CRUD lengkap (pelatih & testimoni bisa diberi foto)
- **Pendaftar** — data dari form pendaftaran website tersimpan di server; ubah status (baru/diproses/selesai), beri catatan, export CSV
- **Admin & Akses** — kelola akun admin dan perannya (khusus superadmin)
- **Akun Saya** — ganti username/password sendiri (wajib konfirmasi password lama)
- **Data & Backup** — export/import JSON dan reset ke data awal (khusus superadmin)

Semua perubahan disimpan di server (`data/db.json`) dan langsung tampil di website, sehingga bisa diakses dari perangkat lain.

## Peran admin

| Peran | Bisa |
|---|---|
| **Superadmin** | Semua fitur: konten, pendaftar, kelola admin, reset data |
| **Editor** | Edit konten website, upload gambar, kelola pendaftar, ubah akun sendiri |
| **Staff Pendaftaran** | Lihat/proses pendaftar (status, catatan, CSV), ubah akun sendiri |
| **Pelatih** | Atur jadwal latihan, ubah akun sendiri |

Hak akses juga ditegakkan di server: pelatih hanya bisa mengubah bagian jadwal, staff pendaftaran hanya bisa mengakses data pendaftar, dan hanya superadmin yang bisa mengelola admin atau reset data.

Gambar yang diunggah disimpan di `data/uploads/` dan otomatis tampil di website (logo, foto cabang, foto pelatih, foto testimoni).

## Pendaftaran anggota

Form pendaftaran di halaman utama mengirim data ke server (nama, kontak, usia, program, cabang, lokasi, catatan). Admin bisa melihatnya di menu **Pendaftar**, mengubah status (**baru → diproses → selesai**), menambah catatan internal, menghapus, atau mengunduh CSV. Data pendaftar disimpan di `data/db.json` (bagian `registrations`).

## Konfigurasi (environment variable)

| Variabel | Default | Keterangan |
|---|---|---|
| `PORT` | `8080` | Port server |
| `HOST` | `127.0.0.1` | Pakai `0.0.0.0` agar bisa diakses dari perangkat lain di jaringan |
| `SATRIA_DATA_DIR` | `./data` | Lokasi penyimpanan database |
| `SATRIA_ADMIN_USER` | `superadmin` | Username admin awal (hanya saat pertama kali) |
| `SATRIA_ADMIN_PASS` | acak | Password admin awal (hanya saat pertama kali) |
| `COOKIE_SECURE` | `0` | Set `1` jika website sudah memakai HTTPS |

## Struktur

```
satria-app/
├── public/            # frontend (HTML, CSS, JS)
│   ├── index.html
│   ├── styles.css
│   ├── script.js
│   ├── admin.js       # logika panel admin
│   └── admin.css
├── data/
│   ├── seed.json      # data awal website
│   ├── db.json        # database (dibuat otomatis, jangan dibagikan)
│   └── uploads/       # gambar hasil upload dari panel admin
├── tools/
│   ├── make-seed.js   # membuat seed.json dari data frontend
│   └── api-test.js    # uji API server
├── server.js
└── package.json
```

## Keamanan

- Password admin disimpan sebagai hash **scrypt** + salt, bukan teks asli
- Sesi login memakai cookie **HttpOnly + SameSite=Strict** (berlaku 8 jam)
- Hak akses dibedakan: **superadmin**, **staff pendaftaran**, dan **pelatih**
- Upload gambar divalidasi tipe & isinya (PNG/JPG/WebP/GIF, maks 3 MB)
- Ada pembatasan percobaan login (10x per 15 menit per IP)
- Header keamanan + Content Security Policy aktif
- Konten admin disajikan lewat API, file sensitif (`data/`, `server.js`) tidak bisa diakses dari web

Untuk dipakai publik: pasang di belakang **HTTPS**, set `COOKIE_SECURE=1`, dan ganti password admin. Untuk skala lebih besar, pertimbangkan multi-admin dengan hak akses dan backup database berkala.

## Menjalankan uji

```bash
node tools/api-test.js
```

## Catatan

- Jika `data/db.json` dihapus, akun admin dan semua perubahan akan dibuat ulang dari awal.
- Backup rutin lewat menu **Data & Backup**. Backup JSON berisi konten, bukan file gambar di `data/uploads/` — salin folder itu terpisah.
- Perubahan terakhir yang disimpan akan menang jika ada dua admin mengedit bersamaan.
