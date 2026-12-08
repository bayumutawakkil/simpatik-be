import dotenv from "dotenv";
dotenv.config();

const isProduction = process.env.NODE_ENV === "production";
const jwtSecret = process.env.JWT_SECRET || "";
if (isProduction && (jwtSecret.length < 32 || jwtSecret === "change-me-in-production")) {
  throw new Error("[FATAL] JWT_SECRET belum diset atau kurang dari 32 karakter di production");
}
if (isProduction && (!process.env.CORS_ORIGIN || process.env.CORS_ORIGIN === "*")) {
  throw new Error("[FATAL] CORS_ORIGIN tidak diset spesifik di production");
}

export const env = {
  DATABASE_URL: process.env.DATABASE_URL!,
  JWT_SECRET: jwtSecret,
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN || "8h",
  PORT: Number(process.env.PORT || 4000),
  CORS_ORIGIN: process.env.CORS_ORIGIN || "*",
  UPLOAD_DIR: process.env.UPLOAD_DIR || (process.env.VERCEL ? "/tmp/uploads" : "./uploads"),
  MAX_UPLOAD_MB: Number(process.env.MAX_UPLOAD_MB || 5),
  ATTENDANCE_THRESHOLD: Number(process.env.ATTENDANCE_THRESHOLD || 75),
  NILAI_DROP_THRESHOLD: Number(process.env.NILAI_DROP_THRESHOLD || 10),
  SEED_ADMIN_EMAIL: process.env.SEED_ADMIN_EMAIL || "admin@simpatik.local",
  SEED_ADMIN_PASSWORD: process.env.SEED_ADMIN_PASSWORD || "admin123",
  STORAGE_DRIVER: process.env.STORAGE_DRIVER || "local",
  SUPABASE_URL: process.env.SUPABASE_URL || "",
  SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY || "",
  SUPABASE_STORAGE_BUCKET: process.env.SUPABASE_STORAGE_BUCKET || "simpatik-uploads",
  TAHFIDZ_HARI_TANPA_SETORAN: Number(process.env.TAHFIDZ_HARI_TANPA_SETORAN || 7),
  NOTIF_EXTERNAL_ENABLED: process.env.NOTIF_EXTERNAL_ENABLED === "true",
  NOTIF_WEBHOOK_URL: process.env.NOTIF_WEBHOOK_URL || "",
};
