import { createRouter, ok, fail, sendError } from "../lib/response";
import { prisma } from "../config/prisma";
import { authMiddleware } from "../middleware/auth";
import { requireRole } from "../middleware/roles";
import { guruForUser, guruClassScope, guruCanAccessSiswa, resolveGuruIdForAdmin } from "../middleware/scope";
import { getActiveSemester } from "../services/academic.service";

export const catatanRouter = createRouter();

catatanRouter.get("/kategori", authMiddleware, (_req, res) => {
  ok(res, { aspek: ["AKADEMIK", "SOSIAL", "EMOSIONAL", "KARAKTER", "KETERAMPILAN"] });
});

catatanRouter.get("/", authMiddleware, async (req: any, res) => {
  const where: any = {};
  const siswaId = req.query.siswaId ? String(req.query.siswaId) : undefined;
  const semesterId = req.query.semesterId ? String(req.query.semesterId) : undefined;
  if (req.query.aspek) where.aspek = req.query.aspek as any;
  if (semesterId) where.semesterId = semesterId;

  if (req.user.role === "GURU") {
    if (siswaId) {
      const allowed = await guruCanAccessSiswa(req.user, siswaId);
      if (!allowed) return fail(res, 403, "FORBIDDEN", "Anda tidak memiliki akses ke catatan siswa ini");
      where.siswaId = siswaId;
    } else {
      const scope = await guruClassScope(req.user.id);
      if (!scope) return fail(res, 403, "FORBIDDEN", "Profil guru tidak ditemukan");
      if (scope.kelasIds !== "all") {
        where.siswa = { kelasId: { in: scope.kelasIds }, deletedAt: null };
      }
    }
  } else if (siswaId) {
    where.siswaId = siswaId;
  }

  ok(res, await prisma.catatanPerkembangan.findMany({ where, orderBy: { tanggal: "desc" } }));
});

catatanRouter.post("/", authMiddleware, requireRole("GURU", "ADMIN"), async (req: any, res) => {
  const { siswaId, semesterId, aspek, isi, tanggal, visibleToParent } = req.body || {};
  let guruId: string;
  if (req.user.role === "GURU") {
    const g = await guruForUser(req.user.id);
    if (!g) return fail(res, 403, "FORBIDDEN", "Profil guru tidak ditemukan");
    const allowed = await guruCanAccessSiswa(req.user, String(siswaId));
    if (!allowed) return fail(res, 403, "FORBIDDEN", "Anda tidak memiliki akses ke siswa ini");
    guruId = g.id;
  } else {
    const resolvedGuruId = await resolveGuruIdForAdmin(req.body.guruId, String(siswaId));
    if (!resolvedGuruId) return fail(res, 400, "VALIDATION_ERROR", "guruId guru yang valid wajib disertakan");
    guruId = resolvedGuruId;
  }
  const activeSem = !semesterId ? await getActiveSemester().catch(() => null) : null;
  try {
    ok(
      res,
      await prisma.catatanPerkembangan.create({
        data: {
          siswaId: String(siswaId),
          guruId,
          semesterId: semesterId ? String(semesterId) : activeSem?.id,
          aspek,
          isi,
          tanggal: new Date(tanggal),
          visibleToParent: Boolean(visibleToParent),
        },
      }),
      "Created"
    );
  } catch (err) {
    sendError(res, err);
  }
});

catatanRouter.put("/:id", authMiddleware, requireRole("GURU", "ADMIN"), async (req: any, res) => {
  const id = String(req.params.id);
  const existing = await prisma.catatanPerkembangan.findUnique({ where: { id } });
  if (!existing) return fail(res, 404, "NOT_FOUND", "Catatan tidak ditemukan");

  if (req.user.role === "GURU") {
    const g = await guruForUser(req.user.id);
    if (!g || existing.guruId !== g.id) {
      return fail(res, 403, "FORBIDDEN", "Anda tidak berhak mengubah catatan ini");
    }
  }

  const { aspek, isi, tanggal, visibleToParent } = req.body || {};
  try {
    ok(
      res,
      await prisma.catatanPerkembangan.update({
        where: { id },
        data: {
          aspek,
          isi,
          tanggal: tanggal ? new Date(tanggal) : undefined,
          ...(typeof visibleToParent === "boolean" ? { visibleToParent } : {}),
        },
      })
    );
  } catch (err) {
    sendError(res, err);
  }
});

catatanRouter.delete("/:id", authMiddleware, requireRole("GURU", "ADMIN"), async (req: any, res) => {
  const id = String(req.params.id);
  const existing = await prisma.catatanPerkembangan.findUnique({ where: { id } });
  if (!existing) return fail(res, 404, "NOT_FOUND", "Catatan tidak ditemukan");

  if (req.user.role === "GURU") {
    const g = await guruForUser(req.user.id);
    if (!g || existing.guruId !== g.id) {
      return fail(res, 403, "FORBIDDEN", "Anda tidak berhak menghapus catatan ini");
    }
  }

  try {
    await prisma.catatanPerkembangan.delete({ where: { id } });
    ok(res, null);
  } catch (err) {
    sendError(res, err);
  }
});
