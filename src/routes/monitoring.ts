import { createRouter, ok, fail } from "../lib/response";
import { prisma } from "../config/prisma";
import { env } from "../config/env";
import { authMiddleware } from "../middleware/auth";
import { guruClassScope, guruCanAccessSiswa, guruCanAccessKelas } from "../middleware/scope";

export const monitoringRouter = createRouter();

monitoringRouter.get("/siswa/:id", authMiddleware, async (req: any, res) => {
  const id = String(req.params.id);

  if (req.user.role === "GURU") {
    const allowed = await guruCanAccessSiswa(req.user, id);
    if (!allowed) return fail(res, 403, "FORBIDDEN", "Anda tidak memiliki akses ke data monitoring siswa ini");
  }

  const [nilai, kehadiran, prestasi] = await Promise.all([
    prisma.nilai.findMany({ where: { siswaId: id } }),
    prisma.kehadiran.findMany({ where: { siswaId: id } }),
    prisma.prestasi.findMany({ where: { siswaId: id } }),
  ]);
  ok(res, { nilai, kehadiran, prestasi });
});

monitoringRouter.get("/indikator", authMiddleware, async (req: any, res) => {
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

  const siswaList = await prisma.siswa.findMany({ where: whereSiswa, select: { id: true, nama: true } });
  const siswaIds = siswaList.map((s) => s.id);

  if (siswaIds.length === 0) {
    return ok(res, []);
  }

  // Agregasi bebas loop N+1
  const [nilaiAgg, hadirAgg, totalAgg] = await Promise.all([
    prisma.nilai.groupBy({
      by: ["siswaId"],
      _avg: { nilai: true },
      where: { siswaId: { in: siswaIds }, ...(periode ? { periode } : {}) },
    }),
    prisma.kehadiran.groupBy({
      by: ["siswaId"],
      _count: { id: true },
      where: { siswaId: { in: siswaIds }, status: "HADIR" },
    }),
    prisma.kehadiran.groupBy({
      by: ["siswaId"],
      _count: { id: true },
      where: { siswaId: { in: siswaIds } },
    }),
  ]);

  const avgMap = new Map(nilaiAgg.map((n) => [n.siswaId, Number(n._avg.nilai || 0)]));
  const hadirMap = new Map(hadirAgg.map((h) => [h.siswaId, h._count.id]));
  const totalMap = new Map(totalAgg.map((t) => [t.siswaId, t._count.id]));

  const result = siswaList.map((s) => {
    const avg = avgMap.get(s.id) || 0;
    const total = totalMap.get(s.id) || 0;
    const hadirCount = hadirMap.get(s.id) || 0;
    const hadir = total ? (hadirCount / total) * 100 : 100;
    let status = "BAIK";
    if (avg < 70 || hadir < env.ATTENDANCE_THRESHOLD) status = "PERHATIAN";
    if (avg < 60 || hadir < 60) status = "KRITIS";
    return {
      siswaId: s.id,
      nama: s.nama,
      rataRata: Math.round(avg * 100) / 100,
      kehadiran: Math.round(hadir * 100) / 100,
      status,
    };
  });

  ok(res, result);
});

monitoringRouter.get("/penurunan", authMiddleware, async (req: any, res) => {
  const periode = String(req.query.periode || "");
  const whereSiswa: any = { deletedAt: null };

  if (req.user.role === "GURU") {
    const scope = await guruClassScope(req.user.id);
    if (!scope) return fail(res, 403, "FORBIDDEN", "Profil guru tidak ditemukan");
    if (scope.kelasIds !== "all") {
      whereSiswa.kelasId = { in: scope.kelasIds };
    }
  }

  const siswaList = await prisma.siswa.findMany({ where: whereSiswa, select: { id: true, nama: true } });
  const siswaIds = siswaList.map((s) => s.id);
  if (siswaIds.length === 0) return ok(res, []);

  // Agregasi bebas loop N+1
  const [curAgg, prevAgg] = await Promise.all([
    prisma.nilai.groupBy({
      by: ["siswaId"],
      _avg: { nilai: true },
      where: { siswaId: { in: siswaIds }, ...(periode ? { periode } : {}) },
    }),
    prisma.nilai.groupBy({
      by: ["siswaId"],
      _avg: { nilai: true },
      where: { siswaId: { in: siswaIds }, ...(periode ? { NOT: { periode } } : {}) },
    }),
  ]);

  const curMap = new Map(curAgg.map((c) => [c.siswaId, Number(c._avg.nilai || 0)]));
  const prevMap = new Map(prevAgg.map((p) => [p.siswaId, Number(p._avg.nilai || 0)]));

  const result = [];
  for (const s of siswaList) {
    const avgCur = curMap.get(s.id) || 0;
    const avgPrev = prevMap.has(s.id) ? prevMap.get(s.id)! : avgCur;
    if (avgPrev - avgCur > env.NILAI_DROP_THRESHOLD) {
      result.push({ siswaId: s.id, nama: s.nama, penurunan: Math.round((avgPrev - avgCur) * 100) / 100 });
    }
  }

  ok(res, result);
});

monitoringRouter.get("/kehadiran-rendah", authMiddleware, async (req: any, res) => {
  const whereSiswa: any = { deletedAt: null };

  if (req.user.role === "GURU") {
    const scope = await guruClassScope(req.user.id);
    if (!scope) return fail(res, 403, "FORBIDDEN", "Profil guru tidak ditemukan");
    if (scope.kelasIds !== "all") {
      whereSiswa.kelasId = { in: scope.kelasIds };
    }
  }

  const siswaList = await prisma.siswa.findMany({ where: whereSiswa, include: { kelas: true } });
  const siswaIds = siswaList.map((s) => s.id);
  if (siswaIds.length === 0) return ok(res, []);

  // Agregasi bebas loop N+1
  const [hadirAgg, totalAgg] = await Promise.all([
    prisma.kehadiran.groupBy({
      by: ["siswaId"],
      _count: { id: true },
      where: { siswaId: { in: siswaIds }, status: "HADIR" },
    }),
    prisma.kehadiran.groupBy({
      by: ["siswaId"],
      _count: { id: true },
      where: { siswaId: { in: siswaIds } },
    }),
  ]);

  const hadirMap = new Map(hadirAgg.map((h) => [h.siswaId, h._count.id]));
  const totalMap = new Map(totalAgg.map((t) => [t.siswaId, t._count.id]));

  const result = [];
  for (const s of siswaList) {
    const total = totalMap.get(s.id) || 0;
    const hadirCount = hadirMap.get(s.id) || 0;
    const pct = total ? (hadirCount / total) * 100 : 100;
    if (pct < env.ATTENDANCE_THRESHOLD) {
      result.push({ siswa: s, persentase: Math.round(pct * 100) / 100 });
    }
  }

  ok(res, result);
});

monitoringRouter.get("/tren", authMiddleware, async (req: any, res) => {
  const siswaId = String(req.query.siswaId);

  if (req.user.role === "GURU") {
    const allowed = await guruCanAccessSiswa(req.user, siswaId);
    if (!allowed) return fail(res, 403, "FORBIDDEN", "Anda tidak memiliki akses ke data tren siswa ini");
  }

  const [nilai, kehadiran] = await Promise.all([
    prisma.nilai.findMany({ where: { siswaId } }),
    prisma.kehadiran.findMany({ where: { siswaId } }),
  ]);
  ok(res, { nilai, kehadiran });
});
