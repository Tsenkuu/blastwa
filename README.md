# WA Broadcast Manager

Aplikasi Node.js untuk mengelola kontak opt-in, import Excel, CRUD data, dan campaign WhatsApp dengan jeda pengiriman 30 detik, 50 detik, atau 1 menit.

## Fitur

- Login admin.
- Database SQLite lokal di `data/app.sqlite`.
- Upload `.xlsx`, `.xlsm`, atau `.csv`.
- CRUD kontak: tambah, edit, hapus, dan cari.
- Grup kontak, bulk pilih semua, opt-in terpilih/semua, hapus terpilih, dan hapus semua kontak.
- Template pesan dengan kolom Excel, misalnya `{{Nama}}`.
- Campaign blast ke semua kontak opt-in atau grup tertentu.
- Detail campaign menampilkan progress persen, filter berhasil/gagal/pending, dan aksi block/hapus untuk kontak gagal.
- Kirim teks saja atau foto dengan caption teks.
- Status koneksi WhatsApp dan mode simulasi.
- Integrasi pengiriman melalui WhatsApp Cloud API resmi atau Baileys QR.

## Menjalankan

```bash
cp .env.example .env
npm install
npm start
```

Buka `http://localhost:3000`.

Login awal:

```text
username: admin
password: admin123
```

Ubah `ADMIN_USERNAME` dan `ADMIN_PASSWORD` di `.env` sebelum database pertama kali dibuat.

## Format Excel

Jika baris pertama berisi header, kolom yang dibaca otomatis:

- Nama: `Nama`, `Name`, `Nama Lengkap`, `Pelanggan`, `Customer`
- Nomor: `Nomor`, `Nomor WhatsApp`, `No HP`, `WA`, `Phone`, `Telepon`
- Izin opsional: `Izin`, `Consent`, `Opt In`, `Status Izin`
- Grup opsional: `Grup`, `Group`, `Nama Grup`, `Kelompok`

Kolom lain disimpan sebagai data tambahan. Jika ada kolom `Kota`, gunakan `{{Kota}}` di template pesan.

Jika file tidak punya header, sistem memakai format fallback:

- Nama dari kolom C
- Nomor WhatsApp dari kolom E
- Kolom lain disimpan sebagai `Kolom A`, `Kolom B`, dan seterusnya
- Jika tidak ada kolom grup, kontak masuk ke grup default dari form upload

## WhatsApp

Mode default adalah `dry_run`, jadi campaign berjalan tanpa mengirim pesan sungguhan.

Untuk pengiriman lewat WhatsApp Cloud API, buka menu WhatsApp dan isi:

- Mode: `Cloud API`
- Graph API Version
- Phone Number ID
- Access Token

Untuk pengiriman lewat QR, pilih mode `Baileys QR`, simpan, lalu klik `Hubungkan QR` dan scan dari WhatsApp > Perangkat Tertaut.

Catatan: WhatsApp Cloud API mengikuti aturan Meta. Untuk percakapan di luar window layanan, akun bisnis biasanya perlu memakai template pesan yang sudah disetujui.

Catatan: Baileys memakai sesi WhatsApp Web. Simpan folder `data/baileys-auth/` secara aman karena berisi credential sesi, dan gunakan hanya untuk kontak yang sudah opt-in.
