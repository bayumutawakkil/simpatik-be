import { createRouter, ok, fail } from "../lib/response";
import { prisma } from "../config/prisma";
import { authMiddleware } from "../middleware/auth";
import { requireRole } from "../middleware/roles";
import { guruClassScope } from "../middleware/scope";

export const dashboardRouter = createRouter();

dashboardRouter.get("/admin", authMiddleware, requireRole("ADMIN", "KEPSEK"), async (_req, res) => {
  const [siswa, guru, kelas, prestasi, pending, totalHalaqah, totalSetoran, totalAyatHafal] = await Promise.all([
    prisma.siswa.count({ where: { deletedAt: null } }),
    prisma.guru.count({ where: { deletedAt: null } }),
    prisma.kelas.count({ where: { deletedAt: null } }),
    prisma.prestasi.count(),
    prisma.prestasi.count({ where: { statusVerifikasi: "PENDING" } }),
    prisma.halaqah?.count ? prisma.halaqah.count({ where: { deletedAt: null } }).catch(() => 0) : Promise.resolve(0),
    prisma.setoranTahfidz?.count ? prisma.setoranTahfidz.count().catch(() => 0) : Promise.resolve(0),
    prisma.progresAyatHafalan?.count ? prisma.progresAyatHafalan.count().catch(() => 0) : Promise.resolve(0),
  ]);
  ok(res, {
    siswa,
    guru,
    kelas,
    prestasi,
    prestasiPending: pending,
    tahfidz: { totalHalaqah, totalSetoran, totalAyatHafal },
  });
});

dashboardRouter.get("/guru", authMiddleware, requireRole("GURU"), async (req: any, res) => {
  const scope = await guruClassScope(req.user.id);
  if (!scope) return ok(res, { kelasDiampu: 0, mapel: 0, siswa: 0, tahfidz: { totalHalaqah: 0, totalSetoran: 0 } });

  const pens = await prisma.penugasanGuru.findMany({
    where: { guruId: scope.guruId },
    select: { mataPelajaranId: true },
  });
  const distinctMapel = new Set(pens.map((p) => p.mataPelajaranId));

  const [halaqahCount, setoranCount] = await Promise.all([
    prisma.halaqah?.count ? prisma.halaqah.count({ where: { muhafizId: scope.guruId, deletedAt: null } }).catch(() => 0) : Promise.resolve(0),
    prisma.setoranTahfidz?.count ? prisma.setoranTahfidz.count({ where: { guruId: scope.guruId } }).catch(() => 0) : Promise.resolve(0),
  ]);

  if (scope.kelasIds === "all") {
    const [kelasDiampu, siswaCount] = await Promise.all([
      prisma.kelas.count({ where: { deletedAt: null } }),
      prisma.siswa.count({ where: { deletedAt: null } }),
    ]);
    return ok(res, {
      kelasDiampu,
      mapel: distinctMapel.size,
      siswa: siswaCount,
      tahfidz: { totalHalaqah: halaqahCount, totalSetoran: setoranCount },
    });
  }

  const siswaCount = scope.kelasIds.length
    ? await prisma.siswa.count({ where: { kelasId: { in: scope.kelasIds }, deletedAt: null } })
    : 0;
  ok(res, {
    kelasDiampu: scope.kelasIds.length,
    mapel: distinctMapel.size,
    siswa: siswaCount,
    tahfidz: { totalHalaqah: halaqahCount, totalSetoran: setoranCount },
  });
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
