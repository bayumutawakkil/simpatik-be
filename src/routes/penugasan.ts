import { createRouter, ok, fail, sendError } from "../lib/response";
import { prisma } from "../config/prisma";
import { authMiddleware } from "../middleware/auth";
import { requireRole } from "../middleware/roles";

export const penugasanRouter = createRouter();

penugasanRouter.get("/", authMiddleware, async (_req, res) => {
  ok(res, await prisma.penugasanGuru.findMany({ include: { guru: true, kelas: true, mapel: true } }));
});

penugasanRouter.post("/", authMiddleware, requireRole("ADMIN"), async (req, res) => {
  const { guruId, kelasId, mataPelajaranId } = req.body || {};
  if (!guruId || !mataPelajaranId) return fail(res, 400, "VALIDATION_ERROR", "Guru dan mata pelajaran wajib dipilih");
  try {
    ok(res, await prisma.penugasanGuru.create({
      data: {
        guruId: String(guruId),
        kelasId: kelasId ? String(kelasId) : null,
        mataPelajaranId: String(mataPelajaranId),
      },
    }));
  } catch (err) {
    sendError(res, err);
  }
});

penugasanRouter.delete("/:id", authMiddleware, requireRole("ADMIN"), async (req, res) => {
  try {
    await prisma.penugasanGuru.delete({ where: { id: String(req.params.id) } });
    ok(res, null);
  } catch (err) {
    sendError(res, err);
  }
});
