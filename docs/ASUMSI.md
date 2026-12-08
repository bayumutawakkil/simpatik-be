# Catatan Asumsi & Keputusan Arsitektur SIMPATIK

Dokumen ini mencatat asumsi teknis, keputusan arsitektur, enum peran terkini (`ADMIN`, `GURU`, `KEPSEK`, `ORANG_TUA`), tipe ID UUID (`gen_random_uuid()`, termasuk `AuditLog`), serta ringkasan implementasi per fase pengembangan SIMPATIK sesuai arahan `AGENT_PROMPT.md`.

---

## Fase 0 — Fondasi (Refactoring, Keamanan, & Scoping)

### 1. Perubahan Utama
- **Backend Refactoring (`be/src/app.ts`):**
  - File monolitik `app.ts` dipecah menjadi router modular di `be/src/routes/` (15 domain: auth, users, kelas, mapel, guru, siswa, penugasan, nilai, kehadiran, prestasi, catatan, monitoring, dashboard, laporan, pengaturan).
  - Helper respons standar terpusat di `be/src/lib/response.ts` (`ok`, `fail`, `sendError`, `wrapHandler`, `createRouter`).
  - Global middleware di `be/src/middleware/` (`authMiddleware`, `requireRole`, `guruClassScope`, `guruCanAccessSiswa`, `guruCanAccessKelas`).
- **Keamanan & Default-Deny Scoping:**
  - Isolasi Guru: Guru hanya dapat mengakses siswa dan kelas di mana guru tersebut adalah wali kelas atau guru mata pelajaran dengan penugasan aktif. Seluruh endpoint GET detail siswa, nilai, kehadiran, prestasi, catatan, monitoring, dan rapor PDF memvalidasi hak akses ini dan mengembalikan `403 Forbidden` (`FORBIDDEN`) jika tidak berhak.
  - CORS diperketat: Menolak origin asing dengan status 403 (`CORS_ERROR`). Di production, server menolak start jika `JWT_SECRET` < 32 karakter atau `CORS_ORIGIN` kosong/wildcard `*`.
  - Rate limiting: Login limiter diperketat (10 request/15 menit), ditambah `ortuLimiter` (60 request/15 menit) untuk persiapan Modul Orang Tua.
- **Eliminasi N+1 Query:**
  - Endpoint `/api/monitoring/indikator`, `/penurunan`, `/kehadiran-rendah`, `/api/kehadiran/peringatan`, dan `/api/dashboard/statistik` diubah dari per-student query loop menjadi agregasi Prisma (`groupBy` untuk rata-rata nilai dan kehadiran).
- **Abstraksi Storage (`StorageService`):**
  - Dibuat `be/src/services/storage.service.ts` dengan interface seragam dan dua driver: `LocalStorageDriver` dan `SupabaseStorageDriver`.
  - Dilengkapi sanitasi path traversal (`resolveUploadPath`) dan pemeriksaan ukuran file serta MIME type.
  - Upload bukti prestasi pada `/api/prestasi` beralih ke `StorageService` menggunakan buffer memori.
- **Frontend Modularisasi (`fe/`):**
  - File monolitik `fe/src/App.tsx` (~3.351 baris) dipangkas menjadi entry point bersih yang mendelegasikan state dan view ke `fe/src/controllers/AppController.tsx` dan `fe/src/views/AppView.tsx`.
  - Client API di `fe/src/api.ts` dilengkapi untuk mencakup seluruh domain akademik, monitoring, dashboard, dan laporan.
  - `academicController.ts` diperbarui agar inisialisasi state menggunakan array kosong dan melakukan fetch data dari API, sedangkan demo state hanya aktif jika `import.meta.env.VITE_DEMO === 'true'`.

### 2. File yang Disentuh / Dibuat
- **Backend (`be/`):**
  - `src/app.ts` (refactored)
  - `src/lib/response.ts` (baru)
  - `src/middleware/auth.ts`, `roles.ts`, `scope.ts` (baru/refactored)
  - `src/routes/*.ts` (15 route modules)
  - `src/services/storage.service.ts` (baru)
  - `src/config/env.ts` (security validation & config storage/supabase)
  - `src/security.ts` (rate limiters)
  - `tests/setupEnv.ts` (timeout adjustment)
  - `tests/fase0_fondasi.test.ts` (19 test cases baru)
- **Frontend (`fe/`):**
  - `src/App.tsx` (refactored)
  - `src/api.ts` (lengkap semua endpoint)
  - `src/controllers/academicController.ts` (kondisional demo state & error handling)

### 3. Keputusan & Asumsi
1. **Fallback Wali Kelas & Penugasan Mapel:**
   Jika seorang guru tercatat sebagai wali kelas dari suatu kelas, guru tersebut berhak mengakses seluruh siswa di kelas tersebut. Jika seorang guru memiliki penugasan mata pelajaran aktif di suatu kelas, guru tersebut juga berhak mengakses data nilai dan progres siswa kelas tersebut dalam konteks penugasan.
2. **CORS Development vs Production:**
   Origin `http://localhost:*` dan `http://127.0.0.1:*` diizinkan pada environment `development` dan `test`. Pada `production`, origin harus terdaftar eksplisit di environment variable `CORS_ORIGIN`.
3. **Storage Driver Default:**
   Default storage driver di environment lokal adalah `local` yang menyimpan berkas ke `be/uploads/`. Driver `supabase` siap diaktifkan melalui `STORAGE_DRIVER=supabase` dengan menyuplai `SUPABASE_URL` dan `SUPABASE_SERVICE_ROLE_KEY`.

### 4. Cara Verifikasi
- **Backend:**
  ```bash
  cd be
  npm test
  npm run build
  ```
- **Frontend:**
  ```bash
  cd fe
  npm test
  npm run build
  ```

---

## Fase 0 Lanjutan — Penyelesaian Fondasi (Keamanan Auth, IDOR Tulis, FE API, & V008)

### 1. Perubahan Utama
- **Autentikasi & Kebocoran Data (`be/`):**
  - Menghapus backdoor password demo dan shortcut username/role generik di `be/src/routes/auth.ts`; verifikasi JWT di `be/src/middleware/auth.ts` dikunci ke algoritma `HS256`.
  - Menutup kebocoran `passwordHash` pada `GET /api/guru/:id` (`be/src/routes/guru.ts`) menggunakan `USER_PUBLIC_SELECT`.
  - Menegakkan `passwordPolicyError` secara konsisten pada `POST /api/users`, `POST /api/users/:id/reset-password` (menghapus fallback `"password123"`), `POST /api/guru`, dan `PUT /api/auth/change-password`.
- **Otorisasi Baca/Tulis & Whitelist KEPSEK (`be/`):**
  - `GET /api/kelas` dan `GET /api/kelas/:id` menerapkan `guruClassScope`/`guruCanAccessKelas`; `GET /api/dashboard/guru` menggunakan `guruClassScope`.
  - Menutup IDOR tulis guru pada `POST /api/kehadiran/batch`, `PUT /api/kehadiran/:id`, `POST/PUT/DELETE /api/prestasi`, `POST /api/prestasi/:id/bukti`, `GET/DELETE /api/prestasi/:id/bukti/:buktiId` (verifikasi `b.prestasiId === req.params.id`), dan `POST/PUT/DELETE /api/catatan-perkembangan`.
  - Menambahkan `resolveGuruIdForAdmin` (`be/src/middleware/scope.ts`) agar pencatatan oleh `ADMIN` tidak fallback ke `req.user.id` yang bukan `Guru.id`.
  - Menyelaraskan whitelist GET `KEPSEK` di `be/src/middleware/auth.ts` (`kelas`, `mata-pelajaran`, `kehadiran`, `catatan-perkembangan`, `monitoring`, `dashboard`) dan mengizinkan `POST /api/auth/logout`.
- **Integrasi FE & Kebersihan Repo (`fe/`):**
  - Menghubungkan `GradesPage`, `AttendancePage`, `MonitoringPage`, `Dashboard`, dan seluruh jenis laporan di `ReportsPage` ke API.
  - Menambahkan `coverage/`, `playwright-report/`, dan `test-results/` ke `fe/.gitignore`.
- **Sinkronisasi Database:**
  - Menambahkan `be/database/migrations/V008__add_kkm_to_mata_pelajaran.sql` dan menerapkan migrasi Prisma `20261111000000_add_kkm_to_mata_pelajaran`.

### 2. Keputusan & Asumsi Tambahan
1. **Fallback `guruId` saat `ADMIN` Mencatat Akademik:**
   Jika `ADMIN` tidak mengirimkan `guruId` eksplisit saat mencatat nilai/kehadiran/prestasi/catatan, sistem mengambil `waliKelasId` kelas siswa yang bersangkutan; jika tidak ada, sistem menolak `400 VALIDATION_ERROR`.
2. **Standar Ambang Kehadiran pada UI:**
   Selama pengaturan dinamis belum diambil per halaman pada Fase 0, UI Kehadiran/Monitoring menampilkan batas peringatan 75% sesuai default `ATTENDANCE_THRESHOLD=75` pada backend.

---

## Fase 1 — Tahun Ajaran, Semester, Riwayat Kelas, & Bobot Nilai

### 1. Perubahan Utama
- Menambahkan model `TahunAjaran`, `Semester`, `RiwayatKelasSiswa`, `BobotNilai`, dan `semesterId` pada `Nilai`, `Kehadiran`, `CatatanPerkembangan`, `Prestasi` (migrasi Prisma `20261208000001_fase1_tahun_ajaran_semester` & SQL `V009`).
- Menambahkan `academic.service.ts` dan router `/api/tahun-ajaran`, `/api/semester`, `/api/riwayat-kelas`, `/api/bobot-nilai`.
- Memperbarui `/api/monitoring/penurunan`, `/api/nilai/rata-rata`, dan `/api/laporan/pdf/rapor/:siswaId`.
- Menambahkan `AcademicYearView.tsx` dan sinkronisasi pemilih semester global FE dengan `GET /api/semester`.

### 2. Keputusan & Asumsi
1. **Backfill `Data Lama`:** Nilai yang tidak dapat dipetakan ke tahun ajaran/semester eksisting dimasukkan ke `0000/0000` (`GANJIL`, `isAktif=false`).
2. **Bobot Nilai Default & Normalisasi Parsial:** Default `20/20/30/30`; jika baru sebagian komponen terisi, rata-rata tertimbang dinormalisasi terhadap total bobot komponen yang terisi.


---

## Fase 2 — Modul Orang Tua

### 1. Perubahan Utama
- Menambahkan `ORANG_TUA`, `HubunganWali`, `WaliSiswa`, `Notifikasi`, `AksesOrtuLog`, `mustChangePassword`, `isPublished`, `visibleToParent`, dan `raporTerbitAt` (`20261208000002_fase2_modul_orang_tua` / `V010`).
- Menambahkan default-deny `ORANG_TUA`, `requireParentOf`, `raporPdf.service.ts`, serta router `/api/ortu`, `/api/notifikasi`, `/api/wali-siswa`, dan `/api/rapor`.
- Menambahkan portal FE orang tua mobile-first, admin manajemen wali & impor CSV, dan PWA manifest + shell service worker.


---

## Fase 3 — Modul Tahfidz

### 1. Perubahan Utama
- Menambahkan model `Surah`, `JuzBatas`, `Halaqah`, `HalaqahAnggota`, `SetoranTahfidz`, `ProgresAyatHafalan`, dan `TargetTahfidz` (`20261208000003_fase3_modul_tahfidz` / `V011`).
- Menambahkan `src/data/quranReference.ts` (114 surah / 6.236 ayat / 30 juz), `src/services/tahfidz.service.ts`, router `/api/tahfidz/*`, serta integrasi ke dashboard, monitoring, dan portal orang tua (`ParentTahfidzView` & `TahfidzView`).

### 2. Keputusan & Asumsi
1. **Persentase Juz Aktual:** Dihitung berdasarkan jumlah ayat sebenarnya di tiap juz (`JuzBatas`), total 6.236 ayat, tanpa asumsi 600 ayat/juz.
2. **Bobot Nilai & Hak Muhafiz:** Default bobot nilai tahfidz `30/30/40` dan `TAHFIDZ_MUHAFIZ_KELOLA_ANGGOTA=false` (hanya admin yang mengelola anggota halaqah secara default).
3. **Tanpa Peringkat Antarsiswa:** Portal orang tua hanya menampilkan capaian & target anak sendiri.


---

## Fase 4 — Notifikasi, Preferensi, & Rapor Tahfidz

### 1. Perubahan Utama
- Menambahkan model `PreferensiNotifikasi` (`20261208000004_fase4_notifikasi_preferensi` / `V012`), `NotificationService` (`src/services/notification.service.ts`) + webhook adapter opsional (`NOTIF_EXTERNAL_ENABLED=false` default), serta pemicu non-blocking pada `kehadiran.ts`, `nilai.ts`, `tahfidz.ts`, `prestasi.ts`, dan `rapor.ts`.
- Menambahkan `GET/PUT /api/notifikasi/preferensi` (`notifikasi.ts`) dan toggle preferensi di FE `NotificationsView`.
- Menambahkan Bagian D (Capaian Tahfidz Al-Qur'an) di `raporPdf.service.ts`.
- Memperbarui `prisma/seed.ts`, melengkapi `be/docs/API.md`, dan menyinkronkan `README.md`.

### 2. Keputusan & Asumsi
1. **Default Aktif:** Preferensi notifikasi yang belum dikonfigurasi dianggap `aktif = true`.
2. **Isolasi Kegagalan Kanal Eksternal:** Kegagalan pengiriman eksternal dicatat ke log dan tidak pernah menggagalkan transaksi utama sekolah maupun request in-app.
