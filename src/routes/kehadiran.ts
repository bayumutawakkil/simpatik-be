import { createRouter, ok, fail, sendError } from "../lib/response";
import { prisma } from "../config/prisma";
import { env } from "../config/env";
import { authMiddleware } from "../middleware/auth";
import { requireRole } from "../middleware/roles";
import { guruForUser, hasPenugasan, guruClassScope, guruCanAccessSiswa, guruCanAccessKelas, resolveGuruIdForAdmin } from "../middleware/scope";
import { getActiveSemester, getAttendanceThreshold } from "../services/academic.service";
import { NotificationService } from "../services/notification.service";

async function checkAndNotifyKehadiran(siswaId: string, status: string, tanggal: Date, semesterId?: string | null) {
  try {
    if (status === "ALPA") {
      await NotificationService.notifyParentsOfSiswa(siswaId, "ALPA", {
        judul: "Peringatan Ketidakhadiran (Alpa)",
        isi: `Siswa tercatat Alpa pada tanggal ${tanggal.toLocaleDateString("id-ID")}.`,
      });
    }
    if (!prisma.kehadiran?.findMany) return;
    const [all, threshold] = await Promise.all([
      prisma.kehadiran.findMany({ where: { siswaId, ...(semesterId ? { semesterId } : {}) } }).catch(() => []),
      getAttendanceThreshold().catch(() => 75),
    ]);
    if (all.length > 0) {
      const hadirCount = all.filter((k) => k.status === "HADIR").length;
      const pct = (hadirCount / all.length) * 100;
      if (pct < threshold) {
        await NotificationService.notifyParentsOfSiswa(siswaId, "KEHADIRAN_RENDAH", {
          judul: "Persentase Kehadiran Di Bawah Batas",
          isi: `Persentase kehadiran siswa saat ini ${Math.round(pct * 100) / 100}% (di bawah ambang ${threshold}%).`,
        });
      }
    }
  } catch {}
}

export const kehadiranRouter = createRouter();

kehadiranRouter.get("/", authMiddleware, async (req: any, res) => {
  const kelasId = req.query.kelasId ? String(req.query.kelasId) : undefined;
  const mapelId = req.query.mataPelajaranId ? String(req.query.mataPelajaranId) : undefined;
  const semesterId = req.query.semesterId ? String(req.query.semesterId) : undefined;
  const tanggal = req.query.tanggal ? String(req.query.tanggal) : undefined;
  const siswaId = req.query.siswaId ? String(req.query.siswaId) : undefined;

  const where: any = {};

  if (req.user.role === "GURU") {
    if (siswaId) {
      const allowed = await guruCanAccessSiswa(req.user, siswaId);
      if (!allowed) return fail(res, 403, "FORBIDDEN", "Anda tidak memiliki akses ke data kehadiran siswa ini");
      where.siswaId = siswaId;
    } else if (kelasId) {
      const allowed = await guruCanAccessKelas(req.user, kelasId);
      if (!allowed) return fail(res, 403, "FORBIDDEN", "Anda tidak memiliki akses ke kelas ini");
      const siswaIds = (await prisma.siswa.findMany({ where: { kelasId, deletedAt: null }, select: { id: true } })).map((s) => s.id);
      where.siswaId = { in: siswaIds };
    } else {
      const scope = await guruClassScope(req.user.id);
      if (!scope) return fail(res, 403, "FORBIDDEN", "Profil guru tidak ditemukan");
      if (scope.kelasIds !== "all") {
        where.siswa = { kelasId: { in: scope.kelasIds }, deletedAt: null };
      }
    }
  } else {
    if (siswaId) {
      where.siswaId = siswaId;
    } else if (kelasId) {
      const siswaIds = (await prisma.siswa.findMany({ where: { kelasId, deletedAt: null }, select: { id: true } })).map((s) => s.id);
      where.siswaId = { in: siswaIds };
    }
  }

  if (mapelId) where.mataPelajaranId = mapelId;
  if (semesterId) where.semesterId = semesterId;
  if (tanggal) where.tanggal = new Date(tanggal);

  ok(res, await prisma.kehadiran.findMany({ where, include: { siswa: true } }));
});

kehadiranRouter.post("/", authMiddleware, requireRole("GURU", "ADMIN"), async (req: any, res) => {
  const { siswaId, mataPelajaranId, semesterId, tanggal, status, keterangan } = req.body || {};
  const siswa = await prisma.siswa.findUnique({ where: { id: String(siswaId) } });
  if (!siswa?.kelasId) return fail(res, 404, "NOT_FOUND", "Siswa tidak ditemukan");

  let guruId: string;
  if (req.user.role === "GURU") {
    const g = await guruForUser(req.user.id);
    if (!g || !(await hasPenugasan(g.id, siswa.kelasId, String(mataPelajaranId)))) {
      return fail(res, 403, "FORBIDDEN", "Tidak memiliki penugasan di kelas ini");
    }
    guruId = g.id;
  } else {
    const resolvedGuruId = await resolveGuruIdForAdmin(req.body.guruId, String(siswaId));
    if (!resolvedGuruId) {
      return fail(res, 400, "VALIDATION_ERROR", "guruId guru yang valid wajib disertakan");
    }
    guruId = resolvedGuruId;
  }

  const activeSem = !semesterId ? await getActiveSemester().catch(() => null) : null;

  try {
    const v = await prisma.kehadiran.create({
      data: {
        siswaId: String(siswaId),
        mataPelajaranId: String(mataPelajaranId),
        guruId,
        semesterId: semesterId ? String(semesterId) : activeSem?.id,
        tanggal: new Date(tanggal),
        status,
        keterangan,
      },
    });
    ok(res, v, "Created");
    void checkAndNotifyKehadiran(String(siswaId), status, new Date(tanggal), v.semesterId);
  } catch (err) {
    sendError(res, err);
  }
});

kehadiranRouter.post("/batch", authMiddleware, requireRole("GURU", "ADMIN"), async (req: any, res) => {
  const { items } = req.body || {};
  const created = [];
  const g = req.user.role === "GURU" ? await guruForUser(req.user.id) : null;
  if (req.user.role === "GURU" && !g) return fail(res, 403, "FORBIDDEN", "Profil guru tidak ditemukan");
  const activeSem = await getActiveSemester().catch(() => null);

  const validItems: { item: any; guruId: string }[] = [];
  for (const it of items || []) {
    const siswa = await prisma.siswa.findUnique({ where: { id: String(it.siswaId) } });
    if (!siswa?.kelasId) {
      if (g) return fail(res, 404, "NOT_FOUND", "Siswa tidak ditemukan atau belum memiliki kelas");
      continue;
    }
    if (g && !(await hasPenugasan(g.id, siswa.kelasId, String(it.mataPelajaranId)))) {
      return fail(res, 403, "FORBIDDEN", "Tidak memiliki penugasan untuk mencatat kehadiran siswa ini");
    }
    const guruId = g ? g.id : await resolveGuruIdForAdmin(it.guruId, String(it.siswaId));
    if (!guruId) continue;
    validItems.push({ item: it, guruId });
  }

  for (const { item: it, guruId } of validItems) {
    try {
      const v = await prisma.kehadiran.create({
        data: {
          siswaId: String(it.siswaId),
          mataPelajaranId: String(it.mataPelajaranId),
          guruId,
          semesterId: it.semesterId ? String(it.semesterId) : activeSem?.id,
          tanggal: new Date(it.tanggal),
          status: it.status,
          keterangan: it.keterangan,
        },
      });
      created.push(v);
    } catch {}
  }
  ok(res, created);
  for (const v of created) {
    void checkAndNotifyKehadiran(v.siswaId, v.status, v.tanggal, v.semesterId);
  }
});

kehadiranRouter.put("/:id", authMiddleware, requireRole("GURU", "ADMIN"), async (req: any, res) => {
  const id = String(req.params.id);
  const { status, keterangan } = req.body || {};
  const existing = await prisma.kehadiran.findUnique({ where: { id } });
  if (!existing) return fail(res, 404, "NOT_FOUND", "Data kehadiran tidak ditemukan");

  if (req.user.role === "GURU") {
    const g = await guruForUser(req.user.id);
    const inScope = await guruCanAccessSiswa(req.user, existing.siswaId);
    if (!g || (existing.guruId !== g.id && !inScope)) {
      return fail(res, 403, "FORBIDDEN", "Anda tidak memiliki akses untuk mengubah kehadiran siswa ini");
    }
  }

  try {
    const updated = await prisma.kehadiran.update({ where: { id }, data: { status, keterangan } });
    ok(res, updated);
    if (status) {
      void checkAndNotifyKehadiran(existing.siswaId, status, existing.tanggal, existing.semesterId);
    }
  } catch (err) {
    sendError(res, err);
  }
});

kehadiranRouter.get("/persentase", authMiddleware, async (req: any, res) => {
  const siswaId = String(req.query.siswaId);
  const mapelId = req.query.mataPelajaranId ? String(req.query.mataPelajaranId) : undefined;
  const semesterId = req.query.semesterId ? String(req.query.semesterId) : undefined;

  if (req.user.role === "GURU") {
    const allowed = await guruCanAccessSiswa(req.user, siswaId);
    if (!allowed) return fail(res, 403, "FORBIDDEN", "Anda tidak memiliki akses ke data kehadiran siswa ini");
  }

  const where: any = { siswaId };
  if (mapelId) where.mataPelajaranId = mapelId;
  if (semesterId) where.semesterId = semesterId;

  const all = await prisma.kehadiran.findMany({ where });
  const hadir = all.filter((k) => k.status === "HADIR").length;
  const pct = all.length ? (hadir / all.length) * 100 : 0;
  ok(res, { persentase: Math.round(pct * 100) / 100, total: all.length, hadir });
});

kehadiranRouter.get("/riwayat", authMiddleware, async (req: any, res) => {
  const siswaId = String(req.query.siswaId);
  const semesterId = req.query.semesterId ? String(req.query.semesterId) : undefined;

  if (req.user.role === "GURU") {
    const allowed = await guruCanAccessSiswa(req.user, siswaId);
    if (!allowed) return fail(res, 403, "FORBIDDEN", "Anda tidak memiliki akses ke data kehadiran siswa ini");
  }

  ok(
    res,
    await prisma.kehadiran.findMany({
      where: { siswaId, ...(semesterId ? { semesterId } : {}) },
      orderBy: { tanggal: "desc" },
    })
  );
});

// Peringatan Kehadiran (Agregasi bebas N+1 & scoped)
kehadiranRouter.get("/peringatan", authMiddleware, async (req: any, res) => {
  const threshold = await getAttendanceThreshold();
  const semesterId = req.query.semesterId ? String(req.query.semesterId) : undefined;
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
