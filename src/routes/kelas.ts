import { createRouter, ok, fail, sendError } from "../lib/response";
import { prisma } from "../config/prisma";
import { authMiddleware } from "../middleware/auth";
import { requireRole } from "../middleware/roles";
import { guruCanAccessKelas, guruClassScope } from "../middleware/scope";

export const kelasRouter = createRouter();

kelasRouter.get("/", authMiddleware, async (req: any, res) => {
  const where: any = { deletedAt: null };
  if (req.user.role === "GURU") {
    const scope = await guruClassScope(req.user.id);
    if (!scope) return fail(res, 403, "FORBIDDEN", "Profil guru tidak ditemukan");
    if (scope.kelasIds !== "all") {
      where.id = { in: scope.kelasIds };
    }
  }
  const list = await prisma.kelas.findMany({
    where,
    include: {
      waliKelas: true,
      _count: { select: { siswa: { where: { deletedAt: null } }, penugasan: true } },
    },
  });
  ok(res, list);
});

kelasRouter.get("/:id", authMiddleware, async (req: any, res) => {
  const id = String(req.params.id);
  if (req.user.role === "GURU") {
    const allowed = await guruCanAccessKelas(req.user, id);
    if (!allowed) return fail(res, 403, "FORBIDDEN", "Anda tidak memiliki akses ke kelas ini");
  }
  const k = await prisma.kelas.findUnique({
    where: { id },
    include: { waliKelas: true, siswa: { where: { deletedAt: null } } },
  });
  if (!k) return fail(res, 404, "NOT_FOUND", "Kelas tidak ditemukan");
  ok(res, k);
});

kelasRouter.post("/", authMiddleware, requireRole("ADMIN"), async (req, res) => {
  const { nama, tingkat, tahunAjaran, waliKelasId } = req.body || {};
  try {
    const k = await prisma.kelas.create({
      data: { nama, tingkat: Number(tingkat), tahunAjaran, waliKelasId: waliKelasId ? String(waliKelasId) : null },
    });
    ok(res, k);
  } catch (err) {
    sendError(res, err);
  }
});

kelasRouter.put("/:id", authMiddleware, requireRole("ADMIN"), async (req, res) => {
  const id = String(req.params.id);
  const { nama, tingkat, tahunAjaran, waliKelasId } = req.body || {};
  try {
    const k = await prisma.kelas.update({
      where: { id },
      data: {
        nama,
        tingkat: tingkat ? Number(tingkat) : undefined,
        tahunAjaran,
        waliKelasId: waliKelasId !== undefined ? (waliKelasId ? String(waliKelasId) : null) : undefined,
      },
    });
    ok(res, k);
  } catch (err) {
    sendError(res, err);
  }
});

kelasRouter.delete("/:id", authMiddleware, requireRole("ADMIN"), async (req, res) => {
  try {
    await prisma.kelas.update({ where: { id: String(req.params.id) }, data: { deletedAt: new Date() } });
    ok(res, null, "Dihapus");
  } catch (err) {
    sendError(res, err);
  }
});

kelasRouter.get("/:id/siswa", authMiddleware, async (req: any, res) => {
  const kelasId = String(req.params.id);
  if (req.user.role === "GURU") {
    const allowed = await guruCanAccessKelas(req.user, kelasId);
    if (!allowed) return fail(res, 403, "FORBIDDEN", "Anda tidak memiliki akses ke kelas ini");
  }
  ok(res, await prisma.siswa.findMany({ where: { kelasId, deletedAt: null } }));
});

kelasRouter.put("/:id/siswa", authMiddleware, requireRole("ADMIN"), async (req, res) => {
  const kelasId = String(req.params.id);
  const { siswaIds } = req.body || {};
  await prisma.siswa.updateMany({ where: { kelasId }, data: { kelasId: null } });
  if (Array.isArray(siswaIds)) {
    await prisma.siswa.updateMany({ where: { id: { in: siswaIds.map(String) } }, data: { kelasId } });
  }
  ok(res, null);
});
