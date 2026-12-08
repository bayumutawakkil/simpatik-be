import { z } from "zod";
import { createRouter, ok, fail, sendError } from "../lib/response";
import { prisma } from "../config/prisma";
import { authMiddleware } from "../middleware/auth";
import { requireRole } from "../middleware/roles";

export const semesterRouter = createRouter();

const createSemesterSchema = z.object({
  tahunAjaranId: z.string().uuid("tahunAjaranId tidak valid"),
  nama: z.enum(["GANJIL", "GENAP"]),
});

semesterRouter.get("/", authMiddleware, async (_req, res) => {
  const list = await prisma.semester.findMany({
    include: { tahunAjaran: true },
    orderBy: [{ tahunAjaran: { nama: "desc" } }, { nama: "asc" }],
  });
  ok(res, list);
});

semesterRouter.get("/aktif", authMiddleware, async (_req, res) => {
  const aktif = await prisma.semester.findFirst({
    where: { isAktif: true },
    include: { tahunAjaran: true },
  });
  if (!aktif) return fail(res, 404, "NOT_FOUND", "Belum ada semester aktif");
  ok(res, aktif);
});

semesterRouter.post("/", authMiddleware, requireRole("ADMIN"), async (req, res) => {
  const parsed = createSemesterSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return fail(res, 400, "VALIDATION_ERROR", parsed.error.issues[0]?.message || "Data tidak valid");
  }
  try {
    const created = await prisma.semester.create({
      data: {
        tahunAjaranId: parsed.data.tahunAjaranId,
        nama: parsed.data.nama,
        isAktif: false,
      },
      include: { tahunAjaran: true },
    });
    ok(res, created, "Semester berhasil dibuat");
  } catch (err) {
    sendError(res, err);
  }
});

semesterRouter.post("/:id/aktifkan", authMiddleware, requireRole("ADMIN"), async (req, res) => {
  const id = String(req.params.id);
  try {
    const target = await prisma.semester.findUnique({ where: { id } });
    if (!target) return fail(res, 404, "NOT_FOUND", "Semester tidak ditemukan");

    const updated = await prisma.$transaction(async (tx) => {
      await tx.semester.updateMany({ where: { isAktif: true }, data: { isAktif: false } });
      return tx.semester.update({
        where: { id },
        data: { isAktif: true },
        include: { tahunAjaran: true },
      });
    });

    ok(res, updated, "Semester berhasil diaktifkan");
  } catch (err) {
    sendError(res, err);
  }
});

semesterRouter.delete("/:id", authMiddleware, requireRole("ADMIN"), async (req, res) => {
  const id = String(req.params.id);
  try {
    const target = await prisma.semester.findUnique({ where: { id } });
    if (!target) return fail(res, 404, "NOT_FOUND", "Semester tidak ditemukan");
    if (target.isAktif) {
      return fail(res, 422, "BUSINESS_RULE", "Tidak dapat menghapus semester yang sedang aktif");
    }
    await prisma.semester.delete({ where: { id } });
    ok(res, null, "Semester dihapus");
  } catch (err) {
    sendError(res, err);
  }
});
