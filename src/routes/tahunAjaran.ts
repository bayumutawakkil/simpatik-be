import { z } from "zod";
import { createRouter, ok, fail, sendError } from "../lib/response";
import { prisma } from "../config/prisma";
import { authMiddleware } from "../middleware/auth";
import { requireRole } from "../middleware/roles";

export const tahunAjaranRouter = createRouter();

const tahunAjaranSchema = z
  .object({
    nama: z.string().regex(/^\d{4}\/\d{4}$/, "Format tahun ajaran harus YYYY/YYYY, contoh 2026/2027"),
    tanggalMulai: z.string().refine((v) => !Number.isNaN(Date.parse(v)), "tanggalMulai tidak valid"),
    tanggalSelesai: z.string().refine((v) => !Number.isNaN(Date.parse(v)), "tanggalSelesai tidak valid"),
    autoCreateSemester: z.boolean().optional(),
  })
  .refine((d) => new Date(d.tanggalSelesai) >= new Date(d.tanggalMulai), {
    message: "tanggalSelesai harus lebih besar atau sama dengan tanggalMulai",
  });

const updateTahunAjaranSchema = z.object({
  nama: z.string().regex(/^\d{4}\/\d{4}$/, "Format tahun ajaran harus YYYY/YYYY").optional(),
  tanggalMulai: z.string().refine((v) => !Number.isNaN(Date.parse(v)), "tanggalMulai tidak valid").optional(),
  tanggalSelesai: z.string().refine((v) => !Number.isNaN(Date.parse(v)), "tanggalSelesai tidak valid").optional(),
});

tahunAjaranRouter.get("/", authMiddleware, async (_req, res) => {
  const data = await prisma.tahunAjaran.findMany({
    orderBy: { nama: "desc" },
    include: { semester: { orderBy: { nama: "asc" } } },
  });
  ok(res, data);
});

tahunAjaranRouter.post("/", authMiddleware, requireRole("ADMIN"), async (req, res) => {
  const parsed = tahunAjaranSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return fail(res, 400, "VALIDATION_ERROR", parsed.error.issues[0]?.message || "Data tidak valid");
  }
  const { nama, tanggalMulai, tanggalSelesai, autoCreateSemester = true } = parsed.data;
  try {
    const created = await prisma.$transaction(async (tx) => {
      const ta = await tx.tahunAjaran.create({
        data: {
          nama,
          tanggalMulai: new Date(tanggalMulai),
          tanggalSelesai: new Date(tanggalSelesai),
        },
      });
      if (autoCreateSemester) {
        await tx.semester.createMany({
          data: [
            { tahunAjaranId: ta.id, nama: "GANJIL", isAktif: false },
            { tahunAjaranId: ta.id, nama: "GENAP", isAktif: false },
          ],
        });
      }
      return tx.tahunAjaran.findUnique({
        where: { id: ta.id },
        include: { semester: { orderBy: { nama: "asc" } } },
      });
    });
    ok(res, created, "Tahun ajaran berhasil dibuat");
  } catch (err) {
    sendError(res, err);
  }
});

tahunAjaranRouter.put("/:id", authMiddleware, requireRole("ADMIN"), async (req, res) => {
  const parsed = updateTahunAjaranSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return fail(res, 400, "VALIDATION_ERROR", parsed.error.issues[0]?.message || "Data tidak valid");
  }
  const id = String(req.params.id);
  const { nama, tanggalMulai, tanggalSelesai } = parsed.data;
  try {
    const updated = await prisma.tahunAjaran.update({
      where: { id },
      data: {
        ...(nama !== undefined ? { nama } : {}),
        ...(tanggalMulai !== undefined ? { tanggalMulai: new Date(tanggalMulai) } : {}),
        ...(tanggalSelesai !== undefined ? { tanggalSelesai: new Date(tanggalSelesai) } : {}),
      },
      include: { semester: { orderBy: { nama: "asc" } } },
    });
    ok(res, updated);
  } catch (err) {
    sendError(res, err);
  }
});

tahunAjaranRouter.delete("/:id", authMiddleware, requireRole("ADMIN"), async (req, res) => {
  const id = String(req.params.id);
  try {
    const activeChild = await prisma.semester.findFirst({ where: { tahunAjaranId: id, isAktif: true } });
    if (activeChild) {
      return fail(res, 422, "BUSINESS_RULE", "Tidak dapat menghapus tahun ajaran yang memiliki semester aktif");
    }
    await prisma.tahunAjaran.delete({ where: { id } });
    ok(res, null, "Tahun ajaran dihapus");
  } catch (err) {
    sendError(res, err);
  }
});
