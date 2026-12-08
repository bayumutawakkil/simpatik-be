import { createRouter, ok, fail } from "../lib/response";
import { prisma } from "../config/prisma";
import { env } from "../config/env";
import { authMiddleware } from "../middleware/auth";
import { guruClassScope, guruCanAccessSiswa } from "../middleware/scope";
import { getAttendanceThreshold, getNilaiDropThreshold, getPreviousSemester } from "../services/academic.service";

export const monitoringRouter = createRouter();

monitoringRouter.get("/siswa/:id", authMiddleware, async (req: any, res) => {
  const id = String(req.params.id);

  if (req.user.role === "GURU") {
    const allowed = await guruCanAccessSiswa(req.user, id);
    if (!allowed) return fail(res, 403, "FORBIDDEN", "Anda tidak memiliki akses ke data monitoring siswa ini");
  }

  const [nilai, kehadiran, prestasi, totalAyatHafal, setoranTerbaru] = await Promise.all([
    prisma.nilai.findMany({ where: { siswaId: id } }),
    prisma.kehadiran.findMany({ where: { siswaId: id } }),
    prisma.prestasi.findMany({ where: { siswaId: id } }),
    prisma.progresAyatHafalan?.count
      ? prisma.progresAyatHafalan.count({ where: { siswaId: id } }).catch(() => 0)
      : Promise.resolve(0),
    prisma.setoranTahfidz?.findMany
      ? prisma.setoranTahfidz
          .findMany({
            where: { siswaId: id },
            orderBy: { tanggal: "desc" },
            take: 5,
          })
          .catch(() => [])
      : Promise.resolve([]),
  ]);
  ok(res, { nilai, kehadiran, prestasi, tahfidz: { totalAyat: totalAyatHafal, setoranTerbaru } });
});

monitoringRouter.get("/indikator", authMiddleware, async (req: any, res) => {
  const kelasId = req.query.kelasId ? String(req.query.kelasId) : undefined;
  const semesterId = req.query.semesterId ? String(req.query.semesterId) : undefined;
  const periode = req.query.periode ? String(req.query.periode) : undefined;
  const whereSiswa: any = { deletedAt: null };
  const threshold = await getAttendanceThreshold();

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
      where: {
        siswaId: { in: siswaIds },
        ...(semesterId ? { semesterId } : periode ? { periode } : {}),
      },
    }),
    prisma.kehadiran.groupBy({
      by: ["siswaId"],
      _count: { id: true },
      where: {
        siswaId: { in: siswaIds },
        status: "HADIR",
        ...(semesterId ? { semesterId } : {}),
      },
    }),
    prisma.kehadiran.groupBy({
      by: ["siswaId"],
      _count: { id: true },
      where: {
        siswaId: { in: siswaIds },
        ...(semesterId ? { semesterId } : {}),
      },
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
    if (avg < 70 || hadir < threshold) status = "PERHATIAN";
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
  const semesterId = req.query.semesterId ? String(req.query.semesterId) : undefined;
  const periode = String(req.query.periode || "");
  const dropThreshold = await getNilaiDropThreshold();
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

  let curWhere: any = { siswaId: { in: siswaIds } };
  let prevWhere: any = { siswaId: { in: siswaIds } };

  if (semesterId) {
    const prevSem = await getPreviousSemester(semesterId);
    if (!prevSem) return ok(res, []);
    curWhere.semesterId = semesterId;
    prevWhere.semesterId = prevSem.id;
  } else if (periode) {
    curWhere.periode = periode;
    prevWhere.NOT = { periode };
  }

  // Agregasi bebas loop N+1
  const [curAgg, prevAgg] = await Promise.all([
    prisma.nilai.groupBy({
      by: ["siswaId"],
      _avg: { nilai: true },
      where: curWhere,
    }),
    prisma.nilai.groupBy({
      by: ["siswaId"],
      _avg: { nilai: true },
      where: prevWhere,
    }),
  ]);

  const curMap = new Map(curAgg.map((c) => [c.siswaId, Number(c._avg.nilai || 0)]));
  const prevMap = new Map(prevAgg.map((p) => [p.siswaId, Number(p._avg.nilai || 0)]));

  const result = [];
  for (const s of siswaList) {
    const avgCur = curMap.get(s.id) || 0;
    const avgPrev = prevMap.has(s.id) ? prevMap.get(s.id)! : avgCur;
    if (avgPrev - avgCur > dropThreshold) {
      result.push({ siswaId: s.id, nama: s.nama, penurunan: Math.round((avgPrev - avgCur) * 100) / 100 });
    }
  }

  ok(res, result);
});

monitoringRouter.get("/kehadiran-rendah", authMiddleware, async (req: any, res) => {
  const semesterId = req.query.semesterId ? String(req.query.semesterId) : undefined;
  const threshold = await getAttendanceThreshold();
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
      where: { siswaId: { in: siswaIds }, status: "HADIR", ...(semesterId ? { semesterId } : {}) },
    }),
    prisma.kehadiran.groupBy({
      by: ["siswaId"],
      _count: { id: true },
      where: { siswaId: { in: siswaIds }, ...(semesterId ? { semesterId } : {}) },
    }),
  ]);

  const hadirMap = new Map(hadirAgg.map((h) => [h.siswaId, h._count.id]));
  const totalMap = new Map(totalAgg.map((t) => [t.siswaId, t._count.id]));

  const result = [];
  for (const s of siswaList) {
    const total = totalMap.get(s.id) || 0;
    const hadirCount = hadirMap.get(s.id) || 0;
    const pct = total ? (hadirCount / total) * 100 : 100;
    if (pct < threshold) {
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
