-- Fase 4: Tabel Preferensi Notifikasi Orang Tua / Pengguna
CREATE TABLE IF NOT EXISTS preferensi_notifikasi (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  jenis VARCHAR(40) NOT NULL,
  aktif BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_preferensi_notifikasi_user_jenis UNIQUE (user_id, jenis)
);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'simpatik_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON preferensi_notifikasi TO simpatik_app;
  END IF;
END $$;
