import { createRouter, ok, fail, sendError } from "../lib/response";
import { prisma } from "../config/prisma";
import { authMiddleware } from "../middleware/auth";
import { requireRole } from "../middleware/roles";

export const mapelRouter = createRouter();

mapelRouter.get("/", authMiddleware, async (_req, res) => {
  ok(res, await prisma.mataPelajaran.findMany({ where: { deletedAt: null } }));
});

mapelRouter.get("/:id", authMiddleware, async (req, res) => {
  const m = await prisma.mataPelajaran.findUnique({ where: { id: String(req.params.id) } });
  if (!m || m.deletedAt) return fail(res, 404, "NOT_FOUND", "Tidak ditemukan");
  ok(res, m);
});

mapelRouter.post("/", authMiddleware, requireRole("ADMIN"), async (req, res) => {
  const { kode, nama, kkm } = req.body || {};
  try {
    ok(res, await prisma.mataPelajaran.create({
      data: {
        kode,
        nama,
        kkm: kkm !== undefined ? Number(kkm) : 75.0,
      },
    }));
  } catch (err) {
    sendError(res, err);
  }
});

mapelRouter.put("/:id", authMiddleware, requireRole("ADMIN"), async (req, res) => {
  const { kode, nama, kkm } = req.body || {};
  try {
    ok(res, await prisma.mataPelajaran.update({
      where: { id: String(req.params.id) },
      data: {
        kode,
        nama,
        kkm: kkm !== undefined ? Number(kkm) : undefined,
      },
    }));
  } catch (err) {
    sendError(res, err);
  }
});

mapelRouter.delete("/:id", authMiddleware, requireRole("ADMIN"), async (req, res) => {
  try {
    await prisma.mataPelajaran.update({ where: { id: String(req.params.id) }, data: { deletedAt: new Date() } });
    ok(res, null);
  } catch (err) {
    sendError(res, err);
  }
});
