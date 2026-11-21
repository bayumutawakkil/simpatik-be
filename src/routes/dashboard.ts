import { createRouter, ok, fail } from "../lib/response";
import { prisma } from "../config/prisma";
import { authMiddleware } from "../middleware/auth";
import { requireRole } from "../middleware/roles";
import { guruForUser, guruClassScope, guruCanAccessKelas } from "../middleware/scope";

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

dashboardRouter.get("/statistik", authMiddleware, async (req: any, res) => {
  const kelasId = req.query.kelasId ? String(req.query.kelasId) : undefined;
  const periode = req.query.periode ? String(req.query.periode) : undefined;
  const whereSiswa: any = { deletedAt: null };

  if (req.user.role === "GURU") {
    const scope = await guruClassScope(req.user.id);
    if (!scope) return fail(res, 403, "FORBIDDEN", "Profil guru tidak ditemukan");

    if (kelasId) {
      if (scope.kelasIds !== "all" && !scope.kelasIds.includes(kelasId)) {
        return fail(res, 403, "FORBIDDEN", "Anda tidak memiliki akses ke kelas ini");
      }
      whereSiswa.kelasId = kelasId;
    } else {
      if (scope.kelasIds !== "all") {
        whereSiswa.kelasId = { in: scope.kelasIds };
      }
    }
  } else if (kelasId) {
    whereSiswa.kelasId = kelasId;
  }

  const siswaList = await prisma.siswa.findMany({
    where: whereSiswa,
    select: { id: true, nama: true },
  });

  const labels = siswaList.map((s) => s.nama);
  const siswaIds = siswaList.map((s) => s.id);

  if (siswaIds.length === 0) {
    return ok(res, { labels: [], nilai: [] });
  }

  // Agregasi bebas loop N+1
  const nilaiAgg = await prisma.nilai.groupBy({
    by: ["siswaId"],
    _avg: { nilai: true },
    where: { siswaId: { in: siswaIds }, ...(periode ? { periode } : {}) },
  });

  const avgMap = new Map(nilaiAgg.map((n) => [n.siswaId, Number(n._avg.nilai || 0)]));
  const nilai = siswaList.map((s) => avgMap.get(s.id) || 0);

  ok(res, { labels, nilai });
});
