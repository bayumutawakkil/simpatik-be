-- ============================================================================
-- MIGRATION: V008__add_kkm_to_mata_pelajaran.sql
-- DESKRIPSI: Sinkronisasi kolom kkm pada mata_pelajaran dengan migrasi Prisma
--            20261111000000_add_kkm_to_mata_pelajaran
-- ============================================================================

BEGIN;

ALTER TABLE mata_pelajaran
  ADD COLUMN IF NOT EXISTS kkm DECIMAL(5,2) NOT NULL DEFAULT 75.00;

COMMIT;
