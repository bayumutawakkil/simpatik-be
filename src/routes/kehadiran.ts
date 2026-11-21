import { createRouter, ok, fail, sendError } from "../lib/response";
import { prisma } from "../config/prisma";
import { env } from "../config/env";
import { authMiddleware } from "../middleware/auth";
import { requireRole } from "../middleware/roles";
import { guruForUser, hasPenugasan } from "../middleware/scope";

export const kehadiranRouter = createRouter();

kehadiranRouter.get("/", authMiddleware, async (req, res) => {
  const kelasId = req.query.kelasId ? String(req.query.kelasId) : undefined;
  const mapelId = req.query.mataPelajaranId ? String(req.query.mataPelajaranId) : undefined;
  const tanggal = req.query.tanggal ? String(req.query.tanggal) : undefined;

  const where: any = {};
  if (kelasId) {
    const siswaIds = (await prisma.siswa.findMany({ where: { kelasId, deletedAt: null }, select: { id: true } })).map((s) => s.id);
    where.siswaId = { in: siswaIds };
  }
  if (mapelId) where.mataPelajaranId = mapelId;
  if (tanggal) where.tanggal = new Date(tanggal);

  ok(res, await prisma.kehadiran.findMany({ where, include: { siswa: true } }));
});

kehadiranRouter.post("/", authMiddleware, requireRole("GURU", "ADMIN"), async (req: any, res) => {
  const { siswaId, mataPelajaranId, tanggal, status, keterangan } = req.body || {};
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
    guruId = String(req.body.guruId || req.user.id);
  }

  try {
    const v = await prisma.kehadiran.create({
      data: {
        siswaId: String(siswaId),
        mataPelajaranId: String(mataPelajaranId),
        guruId,
        tanggal: new Date(tanggal),
        status,
        keterangan,
      },
    });
    ok(res, v, "Created");
  } catch (err) {
    sendError(res, err);
  }
});

kehadiranRouter.post("/batch", authMiddleware, requireRole("GURU", "ADMIN"), async (req: any, res) => {
  const { items } = req.body || {};
  const created = [];
  const g = req.user.role === "GURU" ? await guruForUser(req.user.id) : null;
  if (req.user.role === "GURU" && !g) return fail(res, 403, "FORBIDDEN", "Profil guru tidak ditemukan");

  for (const it of items || []) {
    const siswa = await prisma.siswa.findUnique({ where: { id: String(it.siswaId) } });
    if (!siswa?.kelasId) continue;
    const guruId = g ? g.id : String(it.guruId || req.user.id);
    try {
      const v = await prisma.kehadiran.create({
        data: {
          siswaId: String(it.siswaId),
          mataPelajaranId: String(it.mataPelajaranId),
          guruId,
          tanggal: new Date(it.tanggal),
          status: it.status,
          keterangan: it.keterangan,
        },
      });
      created.push(v);
    } catch {}
  }
  ok(res, created);
});

kehadiranRouter.put("/:id", authMiddleware, requireRole("GURU", "ADMIN"), async (req, res) => {
  const { status, keterangan } = req.body || {};
  try {
    ok(res, await prisma.kehadiran.update({ where: { id: String(req.params.id) }, data: { status, keterangan } }));
  } catch (err) {
    sendError(res, err);
  }
});

kehadiranRouter.get("/persentase", authMiddleware, async (req, res) => {
  const siswaId = String(req.query.siswaId);
  const mapelId = req.query.mataPelajaranId ? String(req.query.mataPelajaranId) : undefined;
  const where: any = { siswaId };
  if (mapelId) where.mataPelajaranId = mapelId;

  const all = await prisma.kehadiran.findMany({ where });
  const hadir = all.filter((k) => k.status === "HADIR").length;
  const pct = all.length ? (hadir / all.length) * 100 : 0;
  ok(res, { persentase: Math.round(pct * 100) / 100, total: all.length, hadir });
});

kehadiranRouter.get("/riwayat", authMiddleware, async (req, res) => {
  ok(res, await prisma.kehadiran.findMany({ where: { siswaId: String(req.query.siswaId) }, orderBy: { tanggal: "desc" } }));
});

kehadiranRouter.get("/peringatan", authMiddleware, async (_req, res) => {
  const threshold = env.ATTENDANCE_THRESHOLD;
  const siswaList = await prisma.siswa.findMany({ where: { deletedAt: null } });
  const result = [];
  for (const s of siswaList) {
    const all = await prisma.kehadiran.findMany({ where: { siswaId: s.id } });
    const hadir = all.filter((k) => k.status === "HADIR").length;
    const pct = all.length ? (hadir / all.length) * 100 : 100;
    if (pct < threshold) result.push({ siswa: s, persentase: Math.round(pct * 100) / 100 });
  }
  ok(res, result);
});
