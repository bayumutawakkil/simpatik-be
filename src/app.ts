import express from "express";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import { env } from "./config/env";
import { ortuLimiter } from "./security";
import { sendError, ok, fail } from "./lib/response";
import { authRouter } from "./routes/auth";
import { usersRouter } from "./routes/users";
import { kelasRouter } from "./routes/kelas";
import { mapelRouter } from "./routes/mapel";
import { guruRouter } from "./routes/guru";
import { siswaRouter } from "./routes/siswa";
import { penugasanRouter } from "./routes/penugasan";
import { nilaiRouter } from "./routes/nilai";
import { kehadiranRouter } from "./routes/kehadiran";
import { prestasiRouter } from "./routes/prestasi";
import { catatanRouter } from "./routes/catatan";
import { monitoringRouter } from "./routes/monitoring";
import { dashboardRouter } from "./routes/dashboard";
import { laporanRouter } from "./routes/laporan";
import { pengaturanRouter } from "./routes/pengaturan";
import { tahunAjaranRouter } from "./routes/tahunAjaran";
import { semesterRouter } from "./routes/semester";
import { riwayatKelasRouter } from "./routes/riwayatKelas";
import { bobotNilaiRouter } from "./routes/bobotNilai";
import { waliSiswaRouter } from "./routes/waliSiswa";
import { raporRouter } from "./routes/rapor";
import { ortuRouter } from "./routes/ortu";
import { notifikasiRouter } from "./routes/notifikasi";
import { tahfidzRouter } from "./routes/tahfidz";

// Patch global untuk serialisasi JSON BigInt agar tidak melempar TypeError
(BigInt.prototype as any).toJSON = function () {
  return this.toString();
};

export const app = express();
app.use(helmet());

const isProduction = process.env.NODE_ENV === "production";
const allowedOrigins =
  env.CORS_ORIGIN === "*"
    ? true
    : env.CORS_ORIGIN.split(",").map((s) => s.trim());

app.use(
  cors({
    origin: (origin, callback) => {
      // Izinkan permintaan tanpa origin (curl, server-to-server, atau mobile apps)
      if (!origin) return callback(null, true);

      if (allowedOrigins === true) {
        if (isProduction) {
          return callback(new Error("CORS origin * tidak diizinkan di production"));
        }
        return callback(null, true);
      }

      if (Array.isArray(allowedOrigins) && allowedOrigins.includes(origin)) {
        return callback(null, true);
      }

      return callback(new Error("Origin tidak diizinkan oleh kebijakan CORS"));
    },
    credentials: true,
  })
);

app.use(morgan("dev"));
app.use(express.json({ limit: "100kb" }));

// Mount routers
app.use("/api/auth", authRouter);
app.use("/api/users", usersRouter);
app.use("/api/kelas", kelasRouter);
app.use("/api/mata-pelajaran", mapelRouter);
app.use("/api/guru", guruRouter);
app.use("/api/siswa", siswaRouter);
app.use("/api/penugasan", penugasanRouter);
app.use("/api/nilai", nilaiRouter);
app.use("/api/kehadiran", kehadiranRouter);
app.use("/api/prestasi", prestasiRouter);
app.use("/api/catatan-perkembangan", catatanRouter);
app.use("/api/monitoring", monitoringRouter);
app.use("/api/dashboard", dashboardRouter);
app.use("/api/laporan", laporanRouter);
app.use("/api/pengaturan", pengaturanRouter);
app.use("/api/tahun-ajaran", tahunAjaranRouter);
app.use("/api/semester", semesterRouter);
app.use("/api/riwayat-kelas", riwayatKelasRouter);
app.use("/api/bobot-nilai", bobotNilaiRouter);
app.use("/api/wali-siswa", waliSiswaRouter);
app.use("/api/rapor", raporRouter);
app.use("/api/ortu", ortuLimiter, ortuRouter);
app.use("/api/notifikasi", notifikasiRouter);
app.use("/api/tahfidz", tahfidzRouter);

// Global error handler
app.use((err: any, _req: any, res: any, _next: any) => {
  if (err.message && err.message.includes("CORS")) {
    return fail(res, 403, "CORS_ERROR", err.message);
  }
  console.error("Unhandled Error:", err);
  sendError(res, err);
});

export { ok, fail, sendError };
export default app;
