import { createRouter, ok, fail, sendError } from "../lib/response";
import { prisma } from "../config/prisma";
import { authMiddleware } from "../middleware/auth";
import { requireRole } from "../middleware/roles";
import { guruForUser } from "../middleware/scope";

export const catatanRouter = createRouter();

catatanRouter.get("/kategori", authMiddleware, (_req, res) => {
  ok(res, { aspek: ["AKADEMIK", "SOSIAL", "EMOSIONAL", "KARAKTER", "KETERAMPILAN"] });
});

catatanRouter.get("/", authMiddleware, async (req, res) => {
  const where: any = {};
  if (req.query.siswaId) where.siswaId = String(req.query.siswaId);
  if (req.query.aspek) where.aspek = req.query.aspek as any;
  ok(res, await prisma.catatanPerkembangan.findMany({ where, orderBy: { tanggal: "desc" } }));
});

catatanRouter.post("/", authMiddleware, requireRole("GURU", "ADMIN"), async (req: any, res) => {
  const { siswaId, aspek, isi, tanggal } = req.body || {};
  let guruId: string;
  if (req.user.role === "GURU") {
    const g = await guruForUser(req.user.id);
    if (!g) return fail(res, 403, "FORBIDDEN", "Profil guru tidak ditemukan");
    guruId = g.id;
  } else {
    guruId = String(req.body.guruId || req.user.id);
  }
  try {
    ok(
      res,
      await prisma.catatanPerkembangan.create({
        data: {
          siswaId: String(siswaId),
          guruId,
          aspek,
          isi,
          tanggal: new Date(tanggal),
        },
      }),
      "Created"
    );
  } catch (err) {
    sendError(res, err);
  }
});

catatanRouter.put("/:id", authMiddleware, requireRole("GURU", "ADMIN"), async (req, res) => {
  const { aspek, isi, tanggal } = req.body || {};
  try {
    ok(
      res,
      await prisma.catatanPerkembangan.update({
        where: { id: String(req.params.id) },
        data: {
          aspek,
          isi,
          tanggal: tanggal ? new Date(tanggal) : undefined,
        },
      })
    );
  } catch (err) {
    sendError(res, err);
  }
});

catatanRouter.delete("/:id", authMiddleware, requireRole("GURU", "ADMIN"), async (req, res) => {
  try {
    await prisma.catatanPerkembangan.delete({ where: { id: String(req.params.id) } });
    ok(res, null);
  } catch (err) {
    sendError(res, err);
  }
});
