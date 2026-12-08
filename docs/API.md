# Dokumentasi REST API SIMPATIK

Semua respons sukses menggunakan format:
```json
{
  "success": true,
  "data": {},
  "message": "Opsional"
}
```

Semua respons error menggunakan format:
```json
{
  "success": false,
  "error": {
    "code": "ERROR_CODE",
    "message": "Pesan bahasa Indonesia"
  }
}
```

Autentikasi menggunakan header `Authorization: Bearer <JWT>`.
Peran (`role`): `ADMIN`, `GURU`, `KEPSEK`, `ORANG_TUA`.

---

## 1. Autentikasi (`/api/auth`)

| Method | Path | Akses | Keterangan |
|---|---|---|---|
| `POST` | `/api/auth/login` | Publik | Masuk dengan `{ email, password }`. Rate limit `loginLimiter`. |
| `POST` | `/api/auth/logout` | Semua role login | Mencatat audit/selesai sesi. |
| `GET` | `/api/auth/me` | Semua role login | Mengembalikan profil user aktif + `mustChangePassword`. |
| `PUT` | `/api/auth/change-password` | Semua role login | Ganti password (`oldPassword`, `newPassword` min 8 karakter huruf+angka). |

Contoh Request `POST /api/auth/login`:
```json
{ "email": "ortu.aulia@simpatik.test", "password": "OrtuSimpatik2026!" }
```

---

## 2. Pengguna & Data Master (`/api/users`, `/api/guru`, `/api/kelas`, `/api/mata-pelajaran`, `/api/siswa`, `/api/penugasan`)

- **Users (`/api/users` — Khusus `ADMIN`):** `GET /`, `POST /`, `PUT /:id`, `POST /:id/reset-password` (wajib mematuhi kebijakan password).
- **Guru (`/api/guru`):** `GET /` (`ADMIN`, `KEPSEK`), `GET /:id` (`ADMIN`, `KEPSEK` — memakai `USER_PUBLIC_SELECT`, tanpa `passwordHash`), `POST /`, `PUT /:id`, `DELETE /:id` (`ADMIN`).
- **Kelas (`/api/kelas`):** `GET /` (scoped ke guru pengampu/wali kelas), `GET /:id`, `GET /:id/siswa`, `POST /`, `PUT /:id`, `DELETE /:id` (`ADMIN`).
- **Mata Pelajaran (`/api/mata-pelajaran`):** `GET /`, `POST /`, `PUT /:id`, `DELETE /:id` (termasuk field `kkm`).
- **Siswa (`/api/siswa`):** `GET /`, `GET /search`, `GET /:id` (scoped `guruClassScope`), `GET /:id/wali` (`ADMIN`, `GURU`), `POST /`, `PUT /:id`, `DELETE /:id` (soft delete `ADMIN`).
- **Penugasan Guru (`/api/penugasan`):** `GET /`, `POST /`, `DELETE /:id` (`ADMIN`).

---

## 3. Tahun Ajaran, Semester, Riwayat Kelas, & Bobot Nilai (Fase 1)

| Method | Path | Akses | Keterangan |
|---|---|---|---|
| `GET` | `/api/tahun-ajaran` | `ADMIN`, `GURU`, `KEPSEK` | Daftar tahun ajaran & semester terkait. |
| `POST/PUT/DELETE` | `/api/tahun-ajaran` | `ADMIN` | CRUD tahun ajaran (`nama` format `YYYY/YYYY`). |
| `GET` | `/api/semester`, `/api/semester/aktif` | `ADMIN`, `GURU`, `KEPSEK` | Daftar semester atau semester aktif tunggal. |
| `POST` | `/api/semester`, `/api/semester/:id/aktifkan` | `ADMIN` | Tambah semester & aktifkan satu semester secara atomik. |
| `GET` | `/api/riwayat-kelas` | `ADMIN`, `GURU`, `KEPSEK` | Filter per `siswaId` / `semesterId`. |
| `POST` | `/api/riwayat-kelas/naik-kelas` | `ADMIN` | Naik kelas massal sambil menjaga riwayat semester sebelumnya. |
| `GET` | `/api/bobot-nilai` | `ADMIN`, `GURU`, `KEPSEK` | Bobot global & per mapel (`HARIAN/TUGAS/UTS/UAS`, total = 100). |
| `PUT` | `/api/bobot-nilai` | `ADMIN` | Simpan bobot global atau per `mataPelajaranId`. |

---

## 4. Akademik: Nilai, Kehadiran, Prestasi, Catatan Perkembangan

- **Nilai (`/api/nilai`):** `GET /`, `GET /rata-rata`, `GET /perkembangan`, `POST /`, `POST /batch`, `PUT /:id`, `PATCH /publikasi` (`isPublished` flag visibilitas orang tua; perubahan nilai published yang turun melebihi `NILAI_DROP_THRESHOLD` memicu notifikasi `NILAI_TURUN`).
- **Kehadiran (`/api/kehadiran`):** `GET /`, `GET /persentase`, `GET /riwayat`, `GET /peringatan`, `POST /`, `POST /batch`, `PUT /:id` (status `ALPA` atau persentase < threshold memicu notifikasi ke orang tua).
- **Prestasi (`/api/prestasi`):** `GET /kategori`, `GET /`, `POST /`, `PUT /:id`, `PATCH /:id/verifikasi` (`ADMIN`; status `DIVERIFIKASI` memicu notifikasi orang tua), `DELETE /:id`, `POST /:id/bukti`, `GET /:id/bukti/:buktiId`, `DELETE /:id/bukti/:buktiId`.
- **Catatan Perkembangan (`/api/catatan-perkembangan`):** `GET /`, `POST /`, `PUT /:id`, `DELETE /:id` (mendukung `visibleToParent` untuk portal orang tua).

---

## 5. Monitoring, Dashboard, Laporan, & Pengaturan

- **Monitoring (`/api/monitoring`):** `GET /siswa/:id`, `GET /indikator`, `GET /penurunan`, `GET /kehadiran-rendah`, `GET /tren` (query agregat bebas N+1, scoped ke `GURU`).
- **Dashboard (`/api/dashboard`):** `GET /admin`, `GET /guru`, `GET /statistik` (memuat ringkasan tahfidz).
- **Laporan (`/api/laporan`):** `GET /siswa`, `GET /nilai` (`mode=matrix`), `GET /kehadiran`, `GET /prestasi`, `GET /pdf/rapor/:siswaId` (PDF resmi termasuk **Bagian D: Capaian Tahfidz Al-Qur'an**).
- **Pengaturan (`/api/pengaturan`):** `GET /ambang-kehadiran`, `PUT /ambang-kehadiran` (`ADMIN`).

---

## 6. Portal Orang Tua, Wali Siswa, Rapor, & Notifikasi (Fase 2 & 4)

Semua endpoint `/api/ortu/*` bersifat **eksklusif `ORANG_TUA`** (`ADMIN`/`GURU`/`KEPSEK` ditolak `403`) dan mewajibkan kepemilikan `WaliSiswa` (dicatat ke `akses_ortu_log`). `ORANG_TUA` yang memanggil route di luar whitelist (`/api/auth/(me|logout|change-password)`, `/api/ortu/*`, `/api/notifikasi*`) ditolak `403`.

| Method | Path | Akses | Keterangan |
|---|---|---|---|
| `GET` | `/api/ortu/anak` | `ORANG_TUA` | Daftar anak terhubung + status perkembangan. |
| `GET` | `/api/ortu/anak/:siswaId/ringkasan` | `ORANG_TUA` (wali) | Nilai terpublikasi, kehadiran, prestasi terverifikasi, ringkasan tahfidz, status rapor, catatan publik. |
| `GET` | `/api/ortu/anak/:siswaId/nilai` | `ORANG_TUA` (wali) | Rincian nilai (`isPublished = true`) & tren antarsemester. |
| `GET` | `/api/ortu/anak/:siswaId/kehadiran` | `ORANG_TUA` (wali) | Rekap & riwayat kehadiran. |
| `GET` | `/api/ortu/anak/:siswaId/prestasi` | `ORANG_TUA` (wali) | Prestasi `DIVERIFIKASI`. |
| `GET` | `/api/ortu/anak/:siswaId/catatan` | `ORANG_TUA` (wali) | Catatan perkembangan (`visibleToParent = true`). |
| `GET` | `/api/ortu/anak/:siswaId/tahfidz` | `ORANG_TUA` (wali) | Progres ayat, peta 30 juz, target, setoran terakhir (tanpa ranking). |
| `GET` | `/api/ortu/anak/:siswaId/rapor/:semesterId/pdf` | `ORANG_TUA` (wali) | Unduh PDF rapor jika `raporTerbitAt` sudah terisi. |
| `GET/POST/DELETE` | `/api/wali-siswa`, `/api/wali-siswa/import-csv` | `ADMIN` | Penautan orang tua-siswa & impor CSV massal (CSPRNG password). |
| `POST` | `/api/rapor/:siswaId/:semesterId/terbitkan` | `ADMIN`, Wali Kelas | Terbitkan rapor siswa & kirim notifikasi `RAPOR_TERBIT`. |
| `GET/PATCH` | `/api/notifikasi`, `/:id/dibaca`, `/baca-semua` | Pemilik notifikasi | Daftar & penandaan baca notifikasi in-app. |
| `GET/PUT` | `/api/notifikasi/preferensi` | Pengguna login | Pengaturan aktif/nonaktif per jenis notifikasi (`ALPA`, `KEHADIRAN_RENDAH`, `NILAI_TURUN`, `TAHFIDZ_SETORAN`, `PRESTASI_TERVERIFIKASI`, `RAPOR_TERBIT`). |

---

## 7. Modul Tahfidz Al-Qur'an (`/api/tahfidz`)

| Method | Path | Akses | Keterangan |
|---|---|---|---|
| `GET` | `/api/tahfidz/surah`, `/api/tahfidz/juz` | `ADMIN`, `GURU`, `KEPSEK` | Referensi 114 surah (6.236 ayat) & batas 30 juz. |
| `GET` | `/api/tahfidz/setoran` | `ADMIN`, `GURU` (scoped), `KEPSEK` | Daftar riwayat setoran. |
| `POST` | `/api/tahfidz/setoran`, `/setoran/batch` | `ADMIN`, Muhafiz/Wali/Guru Mapel | Catat setoran (bobot nilai 30/30/40 server-side, idempoten `ZIYADAH`, guard `MURAJAAH`, picu notifikasi). |
| `PUT/DELETE` | `/api/tahfidz/setoran/:id` | `ADMIN`, Muhafiz/Wali dalam scope | Ubah/hapus setoran & jalankan `rebuildProgres`. |
| `GET` | `/api/tahfidz/progres/:siswaId` | `ADMIN`, `GURU` (scoped), `KEPSEK` | Pure-READ ringkasan ayat, 30 juz, surah, streak, target. |
| `GET` | `/api/tahfidz/progres/kelas/:kelasId`, `/halaqah/:halaqahId` | `ADMIN`, `GURU` (scoped), `KEPSEK` | Agregasi progres kelas / halaqah bebas N+1. |
| `GET/POST/PUT/DELETE` | `/api/tahfidz/halaqah`, `PUT /:id/anggota` | `ADMIN` (Kelola), `GURU` (lihat milik sendiri) | Manajemen halaqah & anggota. |
| `GET/POST/PUT/DELETE` | `/api/tahfidz/target` | `ADMIN` (Kelola), `GURU`/`KEPSEK` (baca) | Target hafalan per kelas/siswa per semester. |
| `GET` | `/api/tahfidz/peringatan` | `ADMIN`, `GURU` (scoped), `KEPSEK` | Siswa belum setor melebihi `TAHFIDZ_HARI_TANPA_SETORAN` hari. |

Contoh Request `POST /api/tahfidz/setoran`:
```json
{
  "siswaId": "uuid-siswa",
  "tanggal": "2026-12-08",
  "jenis": "ZIYADAH",
  "surahMulaiId": 78,
  "ayatMulai": 40,
  "surahSelesaiId": 79,
  "ayatSelesai": 5,
  "nilaiTajwid": 88,
  "nilaiMakhraj": 90,
  "nilaiKelancaran": 92,
  "status": "LANCAR",
  "catatan": "Lancar lintas surah"
}
```
