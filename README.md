# SISPKA DPD 9 JEMBER

Sistem Informasi Portal Publik dan Dashboard Internal Organisasi untuk **DPD 9 JEMBER**.

## Permukaan Aplikasi

1. **Portal Publik (tanpa login)**: Beranda, publikasi/berita/kegiatan yang berstatus `terbit`, struktur organisasi & profil DPC yang diizinkan, anggota terpilih yang secara eksplisit ditandai publik, ringkasan laporan keuangan yang telah disetujui publik, serta kanal aspirasi/pengaduan anonim dan pelacakan tiket mandiri.
2. **Dashboard Internal (terautentikasi & RBAC)**: Ringkasan kerja sesuai peran/unit, manajemen periode kepengurusan & penugasan jabatan, profil anggota (terpisah dari akun login), unit DPD/DPC, alur publikasi & kebijakan konten DPD/DPC, e-voting internal (anggota & pengurus), penanganan aspirasi/pengaduan, keuangan DPD/DPC dengan unggah bukti serta ekspor Excel (`.xlsx`) dan PDF (`.pdf`), surat-menyurat & arsip privat, rapat & tindak lanjut, notifikasi internal, pengaturan, dan audit log append-only.

## Cara Menjalankan

1. Salin berkas contoh konfigurasi lingkungan:
   ```bash
   cp .env.example .env
   ```
   Tidak ada kredensial rahasia di dalam source control. Untuk produksi, atur `SESSION_SECRET` dengan nilai acak panjang, jalankan di balik HTTPS, dan cadangkan direktori `storage/`.
2. Pasang dependensi dan jalankan aplikasi:
   ```bash
   npm install
   npm run dev
   ```
3. Untuk build produksi:
   ```bash
   npm run build
   npm start
   ```
4. Untuk menjalankan uji unit logika bisnis:
   ```bash
   npm test
   ```

## Aktivasi Pengelola Awal

Saat pertama kali dijalankan dengan basis data kosong, buka **Masuk Dashboard** untuk mengakses form **Aktivasi Pengelola Sistem Awal (First-Run Claim)** dan membuat akun Superadmin pertama. Rute aktivasi tersebut otomatis terkunci setelah akun pertama dibuat. Dari dalam dashboard, Superadmin dapat membuat akun pengurus/pejabat/anggota/petugas aspirasi dan mengatur izin RBAC.

## Daftar Placeholder & Keputusan Organisasi yang Belum Ditetapkan

- **Identitas & Sekretariat Resmi**: Nama pejabat aktual, logo resmi, alamat sekretariat, kontak resmi, daftar DPC resmi, dan rentang tanggal periode kepengurusan resmi masih menggunakan placeholder yang dapat diisi melalui menu **Anggota, Periode & DPC** serta **Audit & Pengaturan**.
- **Keuangan Resmi**: Saldo awal per unit, daftar kategori akuntansi resmi, sumber dana resmi, serta nomor rekening resmi belum ditetapkan (rekening sensitif tidak dibuka ke publik).
- **Tata Naskah Dinas**: Pola penomoran surat menggunakan template sementara yang dapat dikonfigurasi pada menu **Audit & Pengaturan**.
- **Notifikasi Eksternal**: Adapter email/SMS/WhatsApp eksternal belum aktif karena kredensial provider organisasi belum tersedia; notifikasi saat ini beroperasi sebagai notifikasi internal aplikasi.
- **Roadmap (Ditunda)**: Dashboard khusus Koorbid ditunda menunggu koordinasi lebih lanjut dengan Ketua DPD dan tidak diklaim selesai pada MVP ini.

## Catatan Anonimitas & Privasi

- Pada mode **Aspirasi Anonim**, identitas pengguna dan catatan kontak tidak diminta dan tidak disimpan pada tabel tiket maupun audit log. Pelapor menerima Nomor Tiket acak dan Kode Akses satu kali (disimpan dalam bentuk hash HMAC-SHA256) untuk melacak tindak lanjut.
- Pada **E-Voting Internal**, pencatatan hak pilih (`eligible_voters`) dipisahkan dari tabel suara (`ballots`) tanpa menyimpan `user_id` di tabel `ballots`, serta dilindungi transaksi database untuk mencegah suara ganda.
