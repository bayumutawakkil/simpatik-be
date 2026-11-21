import { createRouter, ok } from "../lib/response";
import { prisma } from "../config/prisma";
import { authMiddleware } from "../middleware/auth";
import { requireRole } from "../middleware/roles";
import { guruForUser } from "../middleware/scope";

export const dashboardRouter = createRouter();

dashboardRouter.get("/admin", authMiddleware, requireRole("ADMIN", "KEPSEK"), async (_req, res) => {
  const [siswa, guru, kelas, prestasi, pending] = await Promise.all([
    prisma.siswa.count({ where: { deletedAt: null } }),
    prisma.guru.count({ where: { deletedAt: null } }),
    prisma.kelas.count({ where: { deletedAt: null } }),
    prisma.prestasi.count(),
    prisma.prestasi.count({ where: { statusVerifikasi: "PENDING" } }),
  ]);
  ok(res, { siswa, guru, kelas, prestasi, prestasiPending: pending });
});

dashboardRouter.get("/guru", authMiddleware, requireRole("GURU"), async (req: any, res) => {
  const g = await guruForUser(req.user.id);
  if (!g) return ok(res, { kelasDiampu: 0, mapel: 0, siswa: 0 });
  const pens = await prisma.penugasanGuru.findMany({ where: { guruId: g.id } });
  const kelasIds = [...new Set(pens.map((p) => p.kelasId).filter((id): id is string => id !== null))];
  const siswaCount = await prisma.siswa.count({ where: { kelasId: { in: kelasIds }, deletedAt: null } });
  ok(res, { kelasDiampu: kelasIds.length, mapel: pens.length, siswa: siswaCount });
});

dashboardRouter.get("/statistik", authMiddleware, async (req, res) => {
  const kelasId = req.query.kelasId ? String(req.query.kelasId) : undefined;
  const periode = req.query.periode ? String(req.query.periode) : undefined;
  const siswaList = await prisma.siswa.findMany({ where: { deletedAt: null, ...(kelasId ? { kelasId } : {}) } });
  const labels = siswaList.map((s) => s.nama);
  const nilai = [];
  for (const s of siswaList) {
    const vals = await prisma.nilai.findMany({ where: { siswaId: s.id, ...(periode ? { periode } : {}) } });
    nilai.push(vals.length ? vals.reduce((a, b) => a + Number(b.nilai), 0) / vals.length : 0);
  }
  ok(res, { labels, nilai });
});
