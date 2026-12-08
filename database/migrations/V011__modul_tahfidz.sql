-- MIGRATION: V011__modul_tahfidz.sql
BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'jenis_setoran') THEN
    CREATE TYPE "jenis_setoran" AS ENUM ('ZIYADAH', 'MURAJAAH');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'status_setoran') THEN
    CREATE TYPE "status_setoran" AS ENUM ('LANCAR', 'PERLU_PERBAIKAN', 'ULANG');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "surah" (
  "id" INTEGER NOT NULL,
  "nama" VARCHAR(50) NOT NULL,
  "jumlah_ayat" INTEGER NOT NULL,
  CONSTRAINT "surah_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "chk_surah_id" CHECK ("id" BETWEEN 1 AND 114),
  CONSTRAINT "chk_surah_jumlah_ayat" CHECK ("jumlah_ayat" > 0)
);

CREATE TABLE IF NOT EXISTS "juz_batas" (
  "juz" INTEGER NOT NULL,
  "surah_id" INTEGER NOT NULL,
  "ayat" INTEGER NOT NULL,
  CONSTRAINT "juz_batas_pkey" PRIMARY KEY ("juz"),
  CONSTRAINT "chk_juz_range" CHECK ("juz" BETWEEN 1 AND 30),
  CONSTRAINT "chk_juz_ayat" CHECK ("ayat" >= 1),
  CONSTRAINT "fk_juz_batas_surah" FOREIGN KEY ("surah_id") REFERENCES "surah"("id") ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS "halaqah" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "nama" VARCHAR(80) NOT NULL,
  "muhafiz_id" UUID NOT NULL,
  "semester_id" UUID NOT NULL,
  "deleted_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "halaqah_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "fk_halaqah_muhafiz" FOREIGN KEY ("muhafiz_id") REFERENCES "guru"("id") ON DELETE RESTRICT,
  CONSTRAINT "fk_halaqah_semester" FOREIGN KEY ("semester_id") REFERENCES "semester"("id") ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS "idx_halaqah_muhafiz_id" ON "halaqah" ("muhafiz_id");
CREATE INDEX IF NOT EXISTS "idx_halaqah_semester_id" ON "halaqah" ("semester_id");

CREATE TABLE IF NOT EXISTS "halaqah_anggota" (
  "halaqah_id" UUID NOT NULL,
  "siswa_id" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "halaqah_anggota_pkey" PRIMARY KEY ("halaqah_id", "siswa_id"),
  CONSTRAINT "fk_halaqah_anggota_halaqah" FOREIGN KEY ("halaqah_id") REFERENCES "halaqah"("id") ON DELETE CASCADE,
  CONSTRAINT "fk_halaqah_anggota_siswa" FOREIGN KEY ("siswa_id") REFERENCES "siswa"("id") ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS "idx_halaqah_anggota_siswa_id" ON "halaqah_anggota" ("siswa_id");

CREATE TABLE IF NOT EXISTS "setoran_tahfidz" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "siswa_id" UUID NOT NULL,
  "guru_id" UUID NOT NULL,
  "semester_id" UUID NOT NULL,
  "halaqah_id" UUID,
  "tanggal" DATE NOT NULL,
  "jenis" "jenis_setoran" NOT NULL,
  "surah_mulai_id" INTEGER NOT NULL,
  "ayat_mulai" INTEGER NOT NULL,
  "surah_selesai_id" INTEGER NOT NULL,
  "ayat_selesai" INTEGER NOT NULL,
  "jumlah_ayat" INTEGER NOT NULL,
  "nilai_tajwid" DECIMAL(5,2) NOT NULL,
  "nilai_makhraj" DECIMAL(5,2) NOT NULL,
  "nilai_kelancaran" DECIMAL(5,2) NOT NULL,
  "nilai_akhir" DECIMAL(5,2) NOT NULL,
  "status" "status_setoran" NOT NULL,
  "catatan" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "setoran_tahfidz_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "fk_setoran_siswa" FOREIGN KEY ("siswa_id") REFERENCES "siswa"("id") ON DELETE CASCADE,
  CONSTRAINT "fk_setoran_guru" FOREIGN KEY ("guru_id") REFERENCES "guru"("id") ON DELETE RESTRICT,
  CONSTRAINT "fk_setoran_semester" FOREIGN KEY ("semester_id") REFERENCES "semester"("id") ON DELETE RESTRICT,
  CONSTRAINT "fk_setoran_halaqah" FOREIGN KEY ("halaqah_id") REFERENCES "halaqah"("id") ON DELETE SET NULL,
  CONSTRAINT "fk_setoran_surah_mulai" FOREIGN KEY ("surah_mulai_id") REFERENCES "surah"("id") ON DELETE RESTRICT,
  CONSTRAINT "fk_setoran_surah_selesai" FOREIGN KEY ("surah_selesai_id") REFERENCES "surah"("id") ON DELETE RESTRICT,
  CONSTRAINT "chk_setoran_ayat_positif" CHECK ("ayat_mulai" >= 1 AND "ayat_selesai" >= 1 AND "jumlah_ayat" > 0),
  CONSTRAINT "chk_setoran_rentang_urutan" CHECK ("surah_selesai_id" > "surah_mulai_id" OR ("surah_selesai_id" = "surah_mulai_id" AND "ayat_selesai" >= "ayat_mulai")),
  CONSTRAINT "chk_setoran_nilai_rentang" CHECK (
    "nilai_tajwid" BETWEEN 0 AND 100 AND
    "nilai_makhraj" BETWEEN 0 AND 100 AND
    "nilai_kelancaran" BETWEEN 0 AND 100 AND
    "nilai_akhir" BETWEEN 0 AND 100
  )
);

CREATE INDEX IF NOT EXISTS "idx_setoran_tahfidz_siswa_tanggal" ON "setoran_tahfidz" ("siswa_id", "tanggal" DESC);
CREATE INDEX IF NOT EXISTS "idx_setoran_tahfidz_semester_id" ON "setoran_tahfidz" ("semester_id");

CREATE TABLE IF NOT EXISTS "progres_ayat_hafalan" (
  "siswa_id" UUID NOT NULL,
  "surah_id" INTEGER NOT NULL,
  "ayat" INTEGER NOT NULL,
  "pertama_lancar_at" DATE NOT NULL,
  "terakhir_dimurajaah_at" DATE,
  CONSTRAINT "progres_ayat_hafalan_pkey" PRIMARY KEY ("siswa_id", "surah_id", "ayat"),
  CONSTRAINT "fk_progres_siswa" FOREIGN KEY ("siswa_id") REFERENCES "siswa"("id") ON DELETE CASCADE,
  CONSTRAINT "fk_progres_surah" FOREIGN KEY ("surah_id") REFERENCES "surah"("id") ON DELETE RESTRICT,
  CONSTRAINT "chk_progres_ayat_positif" CHECK ("ayat" >= 1)
);

CREATE INDEX IF NOT EXISTS "idx_progres_ayat_siswa_tanggal" ON "progres_ayat_hafalan" ("siswa_id", "pertama_lancar_at");

CREATE TABLE IF NOT EXISTS "target_tahfidz" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "semester_id" UUID NOT NULL,
  "kelas_id" UUID,
  "siswa_id" UUID,
  "target_ayat" INTEGER NOT NULL,
  "keterangan" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "target_tahfidz_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "fk_target_semester" FOREIGN KEY ("semester_id") REFERENCES "semester"("id") ON DELETE CASCADE,
  CONSTRAINT "fk_target_kelas" FOREIGN KEY ("kelas_id") REFERENCES "kelas"("id") ON DELETE CASCADE,
  CONSTRAINT "fk_target_siswa" FOREIGN KEY ("siswa_id") REFERENCES "siswa"("id") ON DELETE CASCADE,
  CONSTRAINT "chk_target_ayat_positif" CHECK ("target_ayat" > 0),
  CONSTRAINT "chk_target_eksklusif" CHECK (("kelas_id" IS NOT NULL AND "siswa_id" IS NULL) OR ("kelas_id" IS NULL AND "siswa_id" IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS "idx_target_tahfidz_semester" ON "target_tahfidz" ("semester_id");

INSERT INTO "surah" ("id", "nama", "jumlah_ayat") VALUES
  (1, 'Al-Fatihah', 7),
  (2, 'Al-Baqarah', 286),
  (3, 'Ali ''Imran', 200),
  (4, 'An-Nisa''', 176),
  (5, 'Al-Ma''idah', 120),
  (6, 'Al-An''am', 165),
  (7, 'Al-A''raf', 206),
  (8, 'Al-Anfal', 75),
  (9, 'At-Taubah', 129),
  (10, 'Yunus', 109),
  (11, 'Hud', 123),
  (12, 'Yusuf', 111),
  (13, 'Ar-Ra''d', 43),
  (14, 'Ibrahim', 52),
  (15, 'Al-Hijr', 99),
  (16, 'An-Nahl', 128),
  (17, 'Al-Isra''', 111),
  (18, 'Al-Kahf', 110),
  (19, 'Maryam', 98),
  (20, 'Taha', 135),
  (21, 'Al-Anbiya''', 112),
  (22, 'Al-Hajj', 78),
  (23, 'Al-Mu''minun', 118),
  (24, 'An-Nur', 64),
  (25, 'Al-Furqan', 77),
  (26, 'Asy-Syu''ara''', 227),
  (27, 'An-Naml', 93),
  (28, 'Al-Qasas', 88),
  (29, 'Al-''Ankabut', 69),
  (30, 'Ar-Rum', 60),
  (31, 'Luqman', 34),
  (32, 'As-Sajdah', 30),
  (33, 'Al-Ahzab', 73),
  (34, 'Saba''', 54),
  (35, 'Fatir', 45),
  (36, 'Yasin', 83),
  (37, 'As-Saffat', 182),
  (38, 'Sad', 88),
  (39, 'Az-Zumar', 75),
  (40, 'Ghafir', 85),
  (41, 'Fussilat', 54),
  (42, 'Asy-Syura', 53),
  (43, 'Az-Zukhruf', 89),
  (44, 'Ad-Dukhan', 59),
  (45, 'Al-Jasiyah', 37),
  (46, 'Al-Ahqaf', 35),
  (47, 'Muhammad', 38),
  (48, 'Al-Fath', 29),
  (49, 'Al-Hujurat', 18),
  (50, 'Qaf', 45),
  (51, 'Az-Zariyat', 60),
  (52, 'At-Tur', 49),
  (53, 'An-Najm', 62),
  (54, 'Al-Qamar', 55),
  (55, 'Ar-Rahman', 78),
  (56, 'Al-Waqi''ah', 96),
  (57, 'Al-Hadid', 29),
  (58, 'Al-Mujadalah', 22),
  (59, 'Al-Hasyr', 24),
  (60, 'Al-Mumtahanah', 13),
  (61, 'As-Saff', 14),
  (62, 'Al-Jumu''ah', 11),
  (63, 'Al-Munafiqun', 11),
  (64, 'At-Tagabun', 18),
  (65, 'At-Talaq', 12),
  (66, 'At-Tahrim', 12),
  (67, 'Al-Mulk', 30),
  (68, 'Al-Qalam', 52),
  (69, 'Al-Haqqah', 52),
  (70, 'Al-Ma''arij', 44),
  (71, 'Nuh', 28),
  (72, 'Al-Jinn', 28),
  (73, 'Al-Muzzammil', 20),
  (74, 'Al-Muddassir', 56),
  (75, 'Al-Qiyamah', 40),
  (76, 'Al-Insan', 31),
  (77, 'Al-Mursalat', 50),
  (78, 'An-Naba''', 40),
  (79, 'An-Nazi''at', 46),
  (80, '''Abasa', 42),
  (81, 'At-Takwir', 29),
  (82, 'Al-Infitar', 19),
  (83, 'Al-Mutaffifin', 36),
  (84, 'Al-Insyiqaq', 25),
  (85, 'Al-Buruj', 22),
  (86, 'At-Tariq', 17),
  (87, 'Al-A''la', 19),
  (88, 'Al-Ghasyiyah', 26),
  (89, 'Al-Fajr', 30),
  (90, 'Al-Balad', 20),
  (91, 'Asy-Syams', 15),
  (92, 'Al-Lail', 21),
  (93, 'Ad-Duha', 11),
  (94, 'Asy-Syarh', 8),
  (95, 'At-Tin', 8),
  (96, 'Al-''Alaq', 19),
  (97, 'Al-Qadr', 5),
  (98, 'Al-Bayyinah', 8),
  (99, 'Az-Zalzalah', 8),
  (100, 'Al-''Adiyat', 11),
  (101, 'Al-Qari''ah', 11),
  (102, 'At-Takasur', 8),
  (103, 'Al-''Asr', 3),
  (104, 'Al-Humazah', 9),
  (105, 'Al-Fil', 5),
  (106, 'Quraisy', 4),
  (107, 'Al-Ma''un', 7),
  (108, 'Al-Kausar', 3),
  (109, 'Al-Kafirun', 6),
  (110, 'An-Nasr', 3),
  (111, 'Al-Lahab', 5),
  (112, 'Al-Ikhlas', 4),
  (113, 'Al-Falaq', 5),
  (114, 'An-Nas', 6)
ON CONFLICT ("id") DO NOTHING;

INSERT INTO "juz_batas" ("juz", "surah_id", "ayat") VALUES
  (1, 1, 1),
  (2, 2, 142),
  (3, 2, 253),
  (4, 3, 93),
  (5, 4, 24),
  (6, 4, 148),
  (7, 5, 82),
  (8, 6, 111),
  (9, 7, 88),
  (10, 8, 41),
  (11, 9, 93),
  (12, 11, 6),
  (13, 12, 53),
  (14, 15, 1),
  (15, 17, 1),
  (16, 18, 75),
  (17, 21, 1),
  (18, 23, 1),
  (19, 25, 21),
  (20, 27, 56),
  (21, 29, 46),
  (22, 33, 31),
  (23, 36, 28),
  (24, 39, 32),
  (25, 41, 47),
  (26, 46, 1),
  (27, 51, 31),
  (28, 58, 1),
  (29, 67, 1),
  (30, 78, 1)
ON CONFLICT ("juz") DO NOTHING;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'simpatik_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
      "surah", "juz_batas", "halaqah", "halaqah_anggota", "setoran_tahfidz", "progres_ayat_hafalan", "target_tahfidz"
    TO simpatik_app;
  END IF;
END $$;

COMMIT;
