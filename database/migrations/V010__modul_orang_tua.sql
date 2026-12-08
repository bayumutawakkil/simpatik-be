-- ============================================================================
-- MIGRATION: V010__modul_orang_tua.sql
-- DESKRIPSI: Role ORANG_TUA, WaliSiswa, Notifikasi, AksesOrtuLog, & visibility
-- ============================================================================

ALTER TYPE "role_pengguna" ADD VALUE IF NOT EXISTS 'ORANG_TUA';

BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'hubungan_wali') THEN
    CREATE TYPE "hubungan_wali" AS ENUM ('AYAH', 'IBU', 'WALI');
  END IF;
END $$;

ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "must_change_password" BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE "nilai" ADD COLUMN IF NOT EXISTS "is_published" BOOLEAN NOT NULL DEFAULT FALSE;
UPDATE "nilai" SET "is_published" = TRUE WHERE "is_published" = FALSE;

ALTER TABLE "catatan_perkembangan" ADD COLUMN IF NOT EXISTS "visible_to_parent" BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE "riwayat_kelas_siswa" ADD COLUMN IF NOT EXISTS "rapor_terbit_at" TIMESTAMPTZ(6);

CREATE TABLE IF NOT EXISTS "wali_siswa" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "user_id" UUID NOT NULL,
  "siswa_id" UUID NOT NULL,
  "hubungan" "hubungan_wali" NOT NULL,
  "is_primary" BOOLEAN NOT NULL DEFAULT FALSE,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "wali_siswa_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "uq_wali_siswa_user_siswa" UNIQUE ("user_id", "siswa_id"),
  CONSTRAINT "fk_wali_siswa_user" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE,
  CONSTRAINT "fk_wali_siswa_siswa" FOREIGN KEY ("siswa_id") REFERENCES "siswa"("id") ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS "idx_wali_siswa_siswa_id" ON "wali_siswa" ("siswa_id");

CREATE TABLE IF NOT EXISTS "notifikasi" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "user_id" UUID NOT NULL,
  "siswa_id" UUID,
  "jenis" VARCHAR(30) NOT NULL,
  "judul" VARCHAR(150) NOT NULL,
  "isi" TEXT NOT NULL,
  "dibaca_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "notifikasi_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "fk_notifikasi_user" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE,
  CONSTRAINT "fk_notifikasi_siswa" FOREIGN KEY ("siswa_id") REFERENCES "siswa"("id") ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS "idx_notifikasi_user_created_at" ON "notifikasi" ("user_id", "created_at" DESC);

CREATE TABLE IF NOT EXISTS "akses_ortu_log" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "user_id" UUID NOT NULL,
  "siswa_id" UUID NOT NULL,
  "endpoint" VARCHAR(200) NOT NULL,
  "waktu" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "akses_ortu_log_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "fk_akses_ortu_user" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE,
  CONSTRAINT "fk_akses_ortu_siswa" FOREIGN KEY ("siswa_id") REFERENCES "siswa"("id") ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS "idx_akses_ortu_log_user_waktu" ON "akses_ortu_log" ("user_id", "waktu" DESC);
CREATE INDEX IF NOT EXISTS "idx_akses_ortu_log_siswa_id" ON "akses_ortu_log" ("siswa_id");

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'simpatik_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "wali_siswa", "notifikasi" TO simpatik_app;
    GRANT SELECT, INSERT ON TABLE "akses_ortu_log" TO simpatik_app;
    REVOKE UPDATE, DELETE ON TABLE "akses_ortu_log" FROM simpatik_app;
  END IF;
END $$;

COMMIT;
