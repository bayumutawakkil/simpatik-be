-- ============================================================================
-- MIGRATION: 20261208000001_fase1_tahun_ajaran_semester
-- DESKRIPSI: Tahun Ajaran, Semester, Riwayat Kelas Siswa, Bobot Nilai & Backfill
-- ============================================================================

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'nama_semester') THEN
    CREATE TYPE "nama_semester" AS ENUM ('GANJIL', 'GENAP');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "tahun_ajaran" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "nama" VARCHAR(9) NOT NULL,
  "tanggal_mulai" DATE NOT NULL,
  "tanggal_selesai" DATE NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "tahun_ajaran_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "uq_tahun_ajaran_nama" UNIQUE ("nama"),
  CONSTRAINT "chk_tahun_ajaran_format" CHECK ("nama" ~ '^\d{4}/\d{4}$'),
  CONSTRAINT "chk_tahun_ajaran_rentang" CHECK ("tanggal_selesai" >= "tanggal_mulai")
);

CREATE TABLE IF NOT EXISTS "semester" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "tahun_ajaran_id" UUID NOT NULL,
  "nama" "nama_semester" NOT NULL,
  "is_aktif" BOOLEAN NOT NULL DEFAULT FALSE,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "semester_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "uq_semester_tahun_nama" UNIQUE ("tahun_ajaran_id", "nama"),
  CONSTRAINT "fk_semester_tahun_ajaran" FOREIGN KEY ("tahun_ajaran_id") REFERENCES "tahun_ajaran"("id") ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "uq_semester_single_active"
  ON "semester" ("is_aktif")
  WHERE "is_aktif" = TRUE;

CREATE TABLE IF NOT EXISTS "riwayat_kelas_siswa" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "siswa_id" UUID NOT NULL,
  "kelas_id" UUID NOT NULL,
  "semester_id" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "riwayat_kelas_siswa_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "uq_riwayat_kelas_siswa_semester" UNIQUE ("siswa_id", "semester_id"),
  CONSTRAINT "fk_riwayat_siswa" FOREIGN KEY ("siswa_id") REFERENCES "siswa"("id") ON DELETE CASCADE,
  CONSTRAINT "fk_riwayat_kelas" FOREIGN KEY ("kelas_id") REFERENCES "kelas"("id") ON DELETE RESTRICT,
  CONSTRAINT "fk_riwayat_semester" FOREIGN KEY ("semester_id") REFERENCES "semester"("id") ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS "idx_riwayat_kelas_kelas_id" ON "riwayat_kelas_siswa" ("kelas_id");
CREATE INDEX IF NOT EXISTS "idx_riwayat_kelas_semester_id" ON "riwayat_kelas_siswa" ("semester_id");

CREATE TABLE IF NOT EXISTS "bobot_nilai" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "mata_pelajaran_id" UUID,
  "harian" SMALLINT NOT NULL,
  "tugas" SMALLINT NOT NULL,
  "uts" SMALLINT NOT NULL,
  "uas" SMALLINT NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "bobot_nilai_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "uq_bobot_nilai_mapel" UNIQUE ("mata_pelajaran_id"),
  CONSTRAINT "fk_bobot_nilai_mapel" FOREIGN KEY ("mata_pelajaran_id") REFERENCES "mata_pelajaran"("id") ON DELETE CASCADE,
  CONSTRAINT "chk_bobot_nilai_range" CHECK (
    "harian" BETWEEN 0 AND 100 AND
    "tugas" BETWEEN 0 AND 100 AND
    "uts" BETWEEN 0 AND 100 AND
    "uas" BETWEEN 0 AND 100
  ),
  CONSTRAINT "chk_bobot_nilai_total" CHECK ("harian" + "tugas" + "uts" + "uas" = 100)
);

CREATE UNIQUE INDEX IF NOT EXISTS "uq_bobot_nilai_global"
  ON "bobot_nilai" (("mata_pelajaran_id" IS NULL))
  WHERE "mata_pelajaran_id" IS NULL;

ALTER TABLE "nilai" ADD COLUMN IF NOT EXISTS "semester_id" UUID REFERENCES "semester"("id") ON DELETE SET NULL;
ALTER TABLE "kehadiran" ADD COLUMN IF NOT EXISTS "semester_id" UUID REFERENCES "semester"("id") ON DELETE SET NULL;
ALTER TABLE "catatan_perkembangan" ADD COLUMN IF NOT EXISTS "semester_id" UUID REFERENCES "semester"("id") ON DELETE SET NULL;
ALTER TABLE "prestasi" ADD COLUMN IF NOT EXISTS "semester_id" UUID REFERENCES "semester"("id") ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS "idx_nilai_semester_id" ON "nilai" ("semester_id");
CREATE INDEX IF NOT EXISTS "idx_kehadiran_semester_id" ON "kehadiran" ("semester_id");
CREATE INDEX IF NOT EXISTS "idx_catatan_semester_id" ON "catatan_perkembangan" ("semester_id");
CREATE INDEX IF NOT EXISTS "idx_prestasi_semester_id" ON "prestasi" ("semester_id");

-- Backfill Tahun Ajaran, Semester, Riwayat Kelas, & Bobot Nilai
DO $$
DECLARE
  v_active_semester_id UUID;
  v_legacy_ta_id UUID;
  v_legacy_sem_id UUID;
BEGIN
  -- 1. Buat TahunAjaran dari nilai kelas.tahun_ajaran yang valid
  INSERT INTO "tahun_ajaran" ("nama", "tanggal_mulai", "tanggal_selesai")
  SELECT DISTINCT
    k."tahun_ajaran",
    make_date(split_part(k."tahun_ajaran", '/', 1)::int, 7, 1),
    make_date(split_part(k."tahun_ajaran", '/', 2)::int, 6, 30)
  FROM "kelas" k
  WHERE k."tahun_ajaran" ~ '^\d{4}/\d{4}$'
  ON CONFLICT ("nama") DO NOTHING;

  -- Fallback jika belum ada TahunAjaran sama sekali
  IF NOT EXISTS (SELECT 1 FROM "tahun_ajaran") THEN
    INSERT INTO "tahun_ajaran" ("nama", "tanggal_mulai", "tanggal_selesai")
    VALUES ('2026/2027', DATE '2026-07-01', DATE '2027-06-30')
    ON CONFLICT ("nama") DO NOTHING;
  END IF;

  -- 2. Buat semester GANJIL dan GENAP untuk tiap tahun ajaran
  INSERT INTO "semester" ("tahun_ajaran_id", "nama", "is_aktif")
  SELECT ta."id", s."nama"::"nama_semester", FALSE
  FROM "tahun_ajaran" ta
  CROSS JOIN (VALUES ('GANJIL'), ('GENAP')) AS s("nama")
  ON CONFLICT ("tahun_ajaran_id", "nama") DO NOTHING;

  -- 3. Pastikan ada tepat satu semester aktif
  SELECT "id" INTO v_active_semester_id FROM "semester" WHERE "is_aktif" = TRUE LIMIT 1;
  IF v_active_semester_id IS NULL THEN
    SELECT sem."id" INTO v_active_semester_id
    FROM "semester" sem
    JOIN "tahun_ajaran" ta ON ta."id" = sem."tahun_ajaran_id"
    WHERE ta."nama" <> '0000/0000'
    ORDER BY ta."nama" DESC, sem."nama" ASC
    LIMIT 1;

    IF v_active_semester_id IS NOT NULL THEN
      UPDATE "semester" SET "is_aktif" = TRUE WHERE "id" = v_active_semester_id;
    END IF;
  END IF;

  -- 4. Backfill nilai.semester_id berdasarkan periode & tahun ajaran yang cocok
  UPDATE "nilai" n
  SET "semester_id" = sem."id"
  FROM "semester" sem
  JOIN "tahun_ajaran" ta ON ta."id" = sem."tahun_ajaran_id"
  WHERE n."semester_id" IS NULL
    AND n."periode" ~ '\d{4}'
    AND ta."nama" LIKE ((regexp_match(n."periode", '(\d{4})'))[1] || '/%')
    AND (
      (UPPER(n."periode") LIKE '%GANJIL%' AND sem."nama" = 'GANJIL') OR
      (UPPER(n."periode") LIKE '%GENAP%' AND sem."nama" = 'GENAP')
    );

  -- Nilai dengan periode tidak terpetakan dipindahkan ke semester khusus Data Lama (0000/0000)
  IF EXISTS (SELECT 1 FROM "nilai" WHERE "semester_id" IS NULL) THEN
    INSERT INTO "tahun_ajaran" ("nama", "tanggal_mulai", "tanggal_selesai")
    VALUES ('0000/0000', DATE '2000-01-01', DATE '2000-12-31')
    ON CONFLICT ("nama") DO NOTHING;

    SELECT "id" INTO v_legacy_ta_id FROM "tahun_ajaran" WHERE "nama" = '0000/0000' LIMIT 1;
    INSERT INTO "semester" ("tahun_ajaran_id", "nama", "is_aktif")
    VALUES (v_legacy_ta_id, 'GANJIL', FALSE)
    ON CONFLICT ("tahun_ajaran_id", "nama") DO NOTHING;

    SELECT "id" INTO v_legacy_sem_id FROM "semester" WHERE "tahun_ajaran_id" = v_legacy_ta_id AND "nama" = 'GANJIL' LIMIT 1;
    UPDATE "nilai" SET "semester_id" = v_legacy_sem_id WHERE "semester_id" IS NULL;
  END IF;

  -- 5. Backfill kehadiran, catatan_perkembangan, prestasi ke semester aktif
  IF v_active_semester_id IS NOT NULL THEN
    UPDATE "kehadiran" SET "semester_id" = v_active_semester_id WHERE "semester_id" IS NULL;
    UPDATE "catatan_perkembangan" SET "semester_id" = v_active_semester_id WHERE "semester_id" IS NULL;
    UPDATE "prestasi" SET "semester_id" = v_active_semester_id WHERE "semester_id" IS NULL;

    -- 6. Backfill riwayat_kelas_siswa dari siswa.kelas_id untuk semester aktif
    INSERT INTO "riwayat_kelas_siswa" ("siswa_id", "kelas_id", "semester_id")
    SELECT s."id", s."kelas_id", v_active_semester_id
    FROM "siswa" s
    WHERE s."deleted_at" IS NULL AND s."kelas_id" IS NOT NULL
    ON CONFLICT ("siswa_id", "semester_id") DO NOTHING;
  END IF;

  -- 7. Default Bobot Nilai global (20/20/30/30)
  IF NOT EXISTS (SELECT 1 FROM "bobot_nilai" WHERE "mata_pelajaran_id" IS NULL) THEN
    INSERT INTO "bobot_nilai" ("mata_pelajaran_id", "harian", "tugas", "uts", "uas")
    VALUES (NULL, 20, 20, 30, 30);
  END IF;

  -- 8. Grant DML untuk role simpatik_app bila role tersedia
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'simpatik_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
      "tahun_ajaran", "semester", "riwayat_kelas_siswa", "bobot_nilai"
    TO simpatik_app;
  END IF;
END $$;
