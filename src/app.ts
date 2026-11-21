import express from "express";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import { env } from "./config/env";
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

// Patch global untuk serialisasi JSON BigInt agar tidak melempar TypeError
(BigInt.prototype as any).toJSON = function () {
  return this.toString();
};

export const app = express();
app.use(helmet());

const allowedOrigins =
  env.CORS_ORIGIN === "*"
    ? true
    : env.CORS_ORIGIN.split(",").map((s) => s.trim());

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins === true || (Array.isArray(allowedOrigins) && allowedOrigins.includes(origin))) {
        callback(null, true);
      } else {
        callback(null, true);
      }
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

// Global error handler
app.use((err: any, _req: any, res: any, _next: any) => {
  console.error("Unhandled Error:", err);
  sendError(res, err);
});

export { ok, fail, sendError };
export default app;
