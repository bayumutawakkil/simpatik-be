import { createRouter, ok } from "../lib/response";
import { prisma } from "../config/prisma";
import { env } from "../config/env";
import { authMiddleware } from "../middleware/auth";

export const monitoringRouter = createRouter();

monitoringRouter.get("/siswa/:id", authMiddleware, async (req, res) => {
  const id = String(req.params.id);
  const [nilai, kehadiran, prestasi] = await Promise.all([
    prisma.nilai.findMany({ where: { siswaId: id } }),
    prisma.kehadiran.findMany({ where: { siswaId: id } }),
    prisma.prestasi.findMany({ where: { siswaId: id } }),
  ]);
  ok(res, { nilai, kehadiran, prestasi });
});

monitoringRouter.get("/indikator", authMiddleware, async (req, res) => {
  const kelasId = req.query.kelasId ? String(req.query.kelasId) : undefined;
  const periode = req.query.periode ? String(req.query.periode) : undefined;
  const siswaList = await prisma.siswa.findMany({ where: { deletedAt: null, ...(kelasId ? { kelasId } : {}) } });
  const result = [];
  for (const s of siswaList) {
    const nilai = await prisma.nilai.findMany({ where: { siswaId: s.id, ...(periode ? { periode } : {}) } });
    const avg = nilai.length ? nilai.reduce((a, b) => a + Number(b.nilai), 0) / nilai.length : 0;
    const kh = await prisma.kehadiran.findMany({ where: { siswaId: s.id } });
    const hadir = kh.length ? (kh.filter((k) => k.status === "HADIR").length / kh.length) * 100 : 100;
    let status = "BAIK";
    if (avg < 70 || hadir < env.ATTENDANCE_THRESHOLD) status = "PERHATIAN";
    if (avg < 60 || hadir < 60) status = "KRITIS";
    result.push({ siswaId: s.id, nama: s.nama, rataRata: Math.round(avg * 100) / 100, kehadiran: Math.round(hadir * 100) / 100, status });
  }
  ok(res, result);
});

monitoringRouter.get("/penurunan", authMiddleware, async (req, res) => {
  const periode = String(req.query.periode || "");
  const siswaList = await prisma.siswa.findMany({ where: { deletedAt: null } });
  const result = [];
  for (const s of siswaList) {
    const cur = await prisma.nilai.findMany({ where: { siswaId: s.id, periode } });
    const avgCur = cur.length ? cur.reduce((a, b) => a + Number(b.nilai), 0) / cur.length : 0;
    const prev = await prisma.nilai.findMany({ where: { siswaId: s.id, NOT: { periode } } });
    const avgPrev = prev.length ? prev.reduce((a, b) => a + Number(b.nilai), 0) / prev.length : avgCur;
    if (avgPrev - avgCur > env.NILAI_DROP_THRESHOLD) {
      result.push({ siswaId: s.id, nama: s.nama, penurunan: Math.round((avgPrev - avgCur) * 100) / 100 });
    }
  }
  ok(res, result);
});

monitoringRouter.get("/kehadiran-rendah", authMiddleware, async (_req, res) => {
  const siswaList = await prisma.siswa.findMany({ where: { deletedAt: null } });
  const result = [];
  for (const s of siswaList) {
    const all = await prisma.kehadiran.findMany({ where: { siswaId: s.id } });
    const hadir = all.filter((k) => k.status === "HADIR").length;
    const pct = all.length ? (hadir / all.length) * 100 : 100;
    if (pct < env.ATTENDANCE_THRESHOLD) result.push({ siswa: s, persentase: Math.round(pct * 100) / 100 });
  }
  ok(res, result);
});

monitoringRouter.get("/tren", authMiddleware, async (req, res) => {
  const siswaId = String(req.query.siswaId);
  const nilai = await prisma.nilai.findMany({ where: { siswaId } });
  const keh = await prisma.kehadiran.findMany({ where: { siswaId } });
  ok(res, { nilai, kehadiran: keh });
});
