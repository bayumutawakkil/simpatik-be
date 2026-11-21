import { createRouter, ok, fail, sendError } from "../lib/response";
import { prisma } from "../config/prisma";
import { authMiddleware } from "../middleware/auth";
import { requireRole } from "../middleware/roles";
import { guruForUser, hasPenugasan, guruClassScope, guruCanAccessSiswa, guruCanAccessKelas } from "../middleware/scope";

export const nilaiRouter = createRouter();

nilaiRouter.get("/", authMiddleware, async (req: any, res) => {
  const kelasId = req.query.kelasId ? String(req.query.kelasId) : undefined;
  const mapelId = req.query.mataPelajaranId ? String(req.query.mataPelajaranId) : undefined;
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
  if (periode) where.periode = periode;
  if (jenis) where.jenis = jenis;

  ok(res, await prisma.nilai.findMany({ where, include: { siswa: true, mapel: true } }));
});

nilaiRouter.post("/", authMiddleware, requireRole("GURU", "ADMIN"), async (req: any, res) => {
  const { siswaId, mataPelajaranId, periode, jenisNilai, nilai, pertemuan } = req.body || {};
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
    guruId = String(req.body.guruId || req.user.id);
  }

  try {
    const v = await prisma.nilai.create({
      data: {
        siswaId: String(siswaId),
        mataPelajaranId: String(mataPelajaranId),
        guruId,
        periode,
        jenis: jenisNilai,
        pertemuan: pertemuan ? Number(pertemuan) : 1,
        nilai: n,
      },
    });
    ok(res, v, "Created");
  } catch (err) {
    sendError(res, err);
  }
});

nilaiRouter.post("/batch", authMiddleware, requireRole("GURU", "ADMIN"), async (req: any, res) => {
  const { items } = req.body || {};
  const created = [];
  const g = req.user.role === "GURU" ? await guruForUser(req.user.id) : null;
  if (req.user.role === "GURU" && !g) return fail(res, 403, "FORBIDDEN", "Profil guru tidak ditemukan");

  for (const it of items || []) {
    const siswa = await prisma.siswa.findUnique({ where: { id: String(it.siswaId) } });
    if (!siswa?.kelasId) continue;
    if (g && !(await hasPenugasan(g.id, siswa.kelasId, String(it.mataPelajaranId)))) continue;
    const guruId = g ? g.id : String(it.guruId || req.user.id);
    try {
      const v = await prisma.nilai.create({
        data: {
          siswaId: String(it.siswaId),
          mataPelajaranId: String(it.mataPelajaranId),
          guruId,
          periode: it.periode,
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
  const { nilai } = req.body || {};
  const n = Number(nilai);
  if (isNaN(n) || n < 0 || n > 100) return fail(res, 400, "VALIDATION_ERROR", "Nilai harus di rentang 0-100");

  const existing = await prisma.nilai.findUnique({ where: { id } });
  if (!existing) return fail(res, 404, "NOT_FOUND", "Nilai tidak ditemukan");

  if (req.user.role === "GURU") {
    const g = await guruForUser(req.user.id);
    if (!g || g.id !== existing.guruId) return fail(res, 403, "FORBIDDEN", "Bukan pencatat nilai ini");
  }

  try {
    const v = await prisma.nilai.update({ where: { id }, data: { nilai: n } });
    await prisma.auditLog.create({
      data: {
        userId: req.user.id,
        aksi: "UPDATE",
        entitas: "nilai",
        entitasId: id,
        dataSebelum: { nilai: Number(existing.nilai) },
        dataSesudah: { nilai: n },
      },
    });
    ok(res, v);
  } catch (err) {
    sendError(res, err);
  }
});

nilaiRouter.get("/rata-rata", authMiddleware, async (req: any, res) => {
  const siswaId = String(req.query.siswaId);
  const periode = req.query.periode ? String(req.query.periode) : undefined;

  if (req.user.role === "GURU") {
    const allowed = await guruCanAccessSiswa(req.user, siswaId);
    if (!allowed) return fail(res, 403, "FORBIDDEN", "Anda tidak memiliki akses ke data nilai siswa ini");
  }

  const where: any = { siswaId };
  if (periode) where.periode = periode;

  const vals = await prisma.nilai.findMany({ where });
  const byMapel: Record<string, number[]> = {};
  vals.forEach((v) => {
    byMapel[v.mataPelajaranId] = byMapel[v.mataPelajaranId] || [];
    byMapel[v.mataPelajaranId].push(Number(v.nilai));
  });

  const perMapel = Object.entries(byMapel).map(([m, arr]) => ({
    mataPelajaranId: m,
    rataRata: Math.round((arr.reduce((a, b) => a + b, 0) / arr.length) * 100) / 100,
  }));

  const all = vals.map((v) => Number(v.nilai));
  const keseluruhan = all.length ? Math.round((all.reduce((a, b) => a + b, 0) / all.length) * 100) / 100 : 0;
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
