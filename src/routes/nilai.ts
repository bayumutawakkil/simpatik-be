import { createRouter, ok, fail, sendError } from "../lib/response";
import { prisma } from "../config/prisma";
import { authMiddleware } from "../middleware/auth";
import { requireRole } from "../middleware/roles";
import { guruForUser, hasPenugasan, guruClassScope, guruCanAccessSiswa, guruCanAccessKelas, resolveGuruIdForAdmin } from "../middleware/scope";
import { env } from "../config/env";
import { computeWeightedAverage, formatSemesterPeriode, getActiveSemester, getBobotMap, getPreviousSemester } from "../services/academic.service";
import { NotificationService } from "../services/notification.service";

async function checkAndNotifyNilaiDrop(siswaId: string, semesterId?: string | null) {
  try {
    if (!semesterId || !prisma.nilai?.findMany) return;
    const prevSem = await getPreviousSemester(semesterId).catch(() => null);
    if (!prevSem) return;

    const [currVals, prevVals] = await Promise.all([
      prisma.nilai.findMany({ where: { siswaId, semesterId, isPublished: true } }).catch(() => []),
      prisma.nilai.findMany({ where: { siswaId, semesterId: prevSem.id, isPublished: true } }).catch(() => []),
    ]);
    if (!currVals.length || !prevVals.length) return;

    const currAvg = currVals.reduce((s, v) => s + Number(v.nilai), 0) / currVals.length;
    const prevAvg = prevVals.reduce((s, v) => s + Number(v.nilai), 0) / prevVals.length;
    const drop = Math.round((prevAvg - currAvg) * 100) / 100;

    if (drop > env.NILAI_DROP_THRESHOLD) {
      await NotificationService.notifyParentsOfSiswa(siswaId, "NILAI_TURUN", {
        judul: "Pemberitahuan Penurunan Nilai",
        isi: `Rata-rata nilai semester berjalan turun ${drop} poin dibanding semester sebelumnya.`,
      });
    }
  } catch {}
}

export const nilaiRouter = createRouter();

nilaiRouter.get("/", authMiddleware, async (req: any, res) => {
  const kelasId = req.query.kelasId ? String(req.query.kelasId) : undefined;
  const mapelId = req.query.mataPelajaranId ? String(req.query.mataPelajaranId) : undefined;
  const semesterId = req.query.semesterId ? String(req.query.semesterId) : undefined;
  const periode = req.query.periode ? String(req.query.periode) : undefined;
  const jenis = req.query.jenisNilai ? (String(req.query.jenisNilai) as any) : undefined;
  const siswaId = req.query.siswaId ? String(req.query.siswaId) : undefined;

  const where: any = {};

  if (req.user.role === "GURU") {
    if (siswaId) {
      const allowed = await guruCanAccessSiswa(req.user, siswaId);
      if (!allowed) return fail(res, 403, "FORBIDDEN", "Anda tidak memiliki akses ke data nilai siswa ini");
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
  else if (periode) where.periode = periode;
  if (jenis) where.jenis = jenis;

  ok(res, await prisma.nilai.findMany({ where, include: { siswa: true, mapel: true } }));
});

nilaiRouter.post("/", authMiddleware, requireRole("GURU", "ADMIN"), async (req: any, res) => {
  const { siswaId, mataPelajaranId, periode, semesterId, jenisNilai, nilai, pertemuan, isPublished } = req.body || {};
  const n = Number(nilai);
  if (isNaN(n) || n < 0 || n > 100) return fail(res, 400, "VALIDATION_ERROR", "Nilai harus berupa angka di rentang 0-100");

  const siswa = await prisma.siswa.findUnique({ where: { id: String(siswaId) } });
  if (!siswa?.kelasId) return fail(res, 404, "NOT_FOUND", "Siswa tidak ditemukan atau belum memiliki kelas");

  let guruId: string;
  if (req.user.role === "GURU") {
    const g = await guruForUser(req.user.id);
    if (!g || !(await hasPenugasan(g.id, siswa.kelasId, String(mataPelajaranId)))) {
      return fail(res, 403, "FORBIDDEN", "Anda tidak memiliki penugasan untuk mengajar mapel ini di kelas siswa");
    }
    guruId = g.id;
  } else {
    const resolvedGuruId = await resolveGuruIdForAdmin(req.body.guruId, String(siswaId));
    if (!resolvedGuruId) {
      return fail(res, 400, "VALIDATION_ERROR", "guruId guru yang valid wajib disertakan");
    }
    guruId = resolvedGuruId;
  }

  let resolvedSemesterId: string | undefined = semesterId ? String(semesterId) : undefined;
  let resolvedPeriode = periode ? String(periode) : undefined;
  if (!resolvedSemesterId || !resolvedPeriode) {
    const activeSem = await getActiveSemester().catch(() => null);
    if (!resolvedSemesterId && activeSem) resolvedSemesterId = activeSem.id;
    if (!resolvedPeriode) resolvedPeriode = activeSem ? formatSemesterPeriode(activeSem) : "2026-GANJIL";
  }

  try {
    const v = await prisma.nilai.create({
      data: {
        siswaId: String(siswaId),
        mataPelajaranId: String(mataPelajaranId),
        guruId,
        semesterId: resolvedSemesterId,
        periode: resolvedPeriode,
        jenis: jenisNilai,
        pertemuan: pertemuan ? Number(pertemuan) : 1,
        nilai: n,
        ...(typeof isPublished === "boolean" ? { isPublished } : {}),
      },
    });
    ok(res, v, "Created");
    if (v.isPublished) {
      void checkAndNotifyNilaiDrop(String(siswaId), resolvedSemesterId);
    }
  } catch (err) {
    sendError(res, err);
  }
});

nilaiRouter.post("/batch", authMiddleware, requireRole("GURU", "ADMIN"), async (req: any, res) => {
  const { items } = req.body || {};
  const created = [];
  const g = req.user.role === "GURU" ? await guruForUser(req.user.id) : null;
  if (req.user.role === "GURU" && !g) return fail(res, 403, "FORBIDDEN", "Profil guru tidak ditemukan");
  const activeSem = await getActiveSemester().catch(() => null);

  for (const it of items || []) {
    const siswa = await prisma.siswa.findUnique({ where: { id: String(it.siswaId) } });
    if (!siswa?.kelasId) continue;
    if (g && !(await hasPenugasan(g.id, siswa.kelasId, String(it.mataPelajaranId)))) continue;
    const guruId = g ? g.id : await resolveGuruIdForAdmin(it.guruId, String(it.siswaId));
    if (!guruId) continue;
    try {
      const v = await prisma.nilai.create({
        data: {
          siswaId: String(it.siswaId),
          mataPelajaranId: String(it.mataPelajaranId),
          guruId,
          semesterId: it.semesterId ? String(it.semesterId) : activeSem?.id,
          periode: it.periode || (activeSem ? formatSemesterPeriode(activeSem) : "2026-GANJIL"),
          jenis: it.jenisNilai,
          pertemuan: it.pertemuan ? Number(it.pertemuan) : 1,
          nilai: Number(it.nilai),
        },
      });
      created.push(v);
    } catch {}
  }
  ok(res, created);
});

nilaiRouter.put("/:id", authMiddleware, requireRole("GURU", "ADMIN"), async (req: any, res) => {
  const id = String(req.params.id);
  const { nilai, isPublished } = req.body || {};
  const n = nilai !== undefined ? Number(nilai) : undefined;
  if (n !== undefined && (isNaN(n) || n < 0 || n > 100)) {
    return fail(res, 400, "VALIDATION_ERROR", "Nilai harus di rentang 0-100");
  }

  const existing = await prisma.nilai.findUnique({ where: { id } });
  if (!existing) return fail(res, 404, "NOT_FOUND", "Nilai tidak ditemukan");

  if (req.user.role === "GURU") {
    const g = await guruForUser(req.user.id);
    if (!g || g.id !== existing.guruId) return fail(res, 403, "FORBIDDEN", "Bukan pencatat nilai ini");
  }

  try {
    const v = await prisma.nilai.update({
      where: { id },
      data: {
        ...(n !== undefined ? { nilai: n } : {}),
        ...(typeof isPublished === "boolean" ? { isPublished } : {}),
      },
    });
    await prisma.auditLog.create({
      data: {
        userId: req.user.id,
        aksi: "UPDATE",
        entitas: "nilai",
        entitasId: id,
        dataSebelum: { nilai: Number(existing.nilai), isPublished: existing.isPublished },
        dataSesudah: { nilai: n ?? Number(existing.nilai), isPublished: v.isPublished },
      },
    });
    ok(res, v);
    if (v.isPublished) {
      void checkAndNotifyNilaiDrop(v.siswaId, v.semesterId);
    }
  } catch (err) {
    sendError(res, err);
  }
});

nilaiRouter.patch("/publikasi", authMiddleware, requireRole("GURU", "ADMIN"), async (req: any, res) => {
  const { kelasId, mataPelajaranId, semesterId, isPublished = true } = req.body || {};
  const where: any = {};
  if (mataPelajaranId) where.mataPelajaranId = String(mataPelajaranId);
  if (semesterId) where.semesterId = String(semesterId);
  if (kelasId) {
    if (req.user.role === "GURU" && !(await guruCanAccessKelas(req.user, String(kelasId)))) {
      return fail(res, 403, "FORBIDDEN", "Anda tidak memiliki akses ke kelas ini");
    }
    where.siswa = { kelasId: String(kelasId), deletedAt: null };
  } else if (req.user.role === "GURU") {
    const g = await guruForUser(req.user.id);
    if (!g) return fail(res, 403, "FORBIDDEN", "Profil guru tidak ditemukan");
    where.guruId = g.id;
  }

  try {
    const updated = await prisma.nilai.updateMany({
      where,
      data: { isPublished: Boolean(isPublished) },
    });
    ok(res, { updatedCount: updated.count, isPublished: Boolean(isPublished) });
  } catch (err) {
    sendError(res, err);
  }
});

nilaiRouter.get("/rata-rata", authMiddleware, async (req: any, res) => {
  const siswaId = String(req.query.siswaId);
  const semesterId = req.query.semesterId ? String(req.query.semesterId) : undefined;
  const periode = req.query.periode ? String(req.query.periode) : undefined;

  if (req.user.role === "GURU") {
    const allowed = await guruCanAccessSiswa(req.user, siswaId);
    if (!allowed) return fail(res, 403, "FORBIDDEN", "Anda tidak memiliki akses ke data nilai siswa ini");
  }

  const where: any = { siswaId };
  if (semesterId) where.semesterId = semesterId;
  else if (periode) where.periode = periode;

  const [vals, bobotMap] = await Promise.all([
    prisma.nilai.findMany({ where }),
    getBobotMap(),
  ]);

  const byMapel: Record<string, { jenis: string; nilai: number }[]> = {};
  vals.forEach((v) => {
    byMapel[v.mataPelajaranId] = byMapel[v.mataPelajaranId] || [];
    byMapel[v.mataPelajaranId].push({ jenis: v.jenis, nilai: Number(v.nilai) });
  });

  const perMapel = Object.entries(byMapel).map(([m, arr]) => ({
    mataPelajaranId: m,
    rataRata: computeWeightedAverage(arr, bobotMap.byMapel.get(m) ?? bobotMap.global),
  }));

  const keseluruhan = perMapel.length
    ? Math.round((perMapel.reduce((a, b) => a + b.rataRata, 0) / perMapel.length) * 100) / 100
    : 0;
  ok(res, { perMapel, keseluruhan });
});

nilaiRouter.get("/perkembangan", authMiddleware, async (req: any, res) => {
  const siswaId = String(req.query.siswaId);
  const mapelId = String(req.query.mataPelajaranId);

  if (req.user.role === "GURU") {
    const allowed = await guruCanAccessSiswa(req.user, siswaId);
    if (!allowed) return fail(res, 403, "FORBIDDEN", "Anda tidak memiliki akses ke data nilai siswa ini");
  }

  const vals = await prisma.nilai.findMany({ where: { siswaId, mataPelajaranId: mapelId }, orderBy: { createdAt: "asc" } });
  ok(res, vals);
});
