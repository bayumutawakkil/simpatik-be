# Catatan Asumsi & Keputusan Arsitektur SIMPATIK

Dokumen ini mencatat asumsi teknis, keputusan arsitektur, dan ringkasan implementasi per fase pengembangan SIMPATIK sesuai arahan `AGENT_PROMPT.md`.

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
  *Hasil:* 5 test suites lulus (50 tests passed), TypeScript build 0 error.
- **Frontend:**
  ```bash
  cd fe
  npm test
  npm run build
  ```
  *Hasil:* 3 test suites lulus (28 tests passed), Vite build sukses tanpa warning/error.
