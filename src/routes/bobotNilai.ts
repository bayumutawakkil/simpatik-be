import { z } from "zod";
import { createRouter, ok, fail, sendError } from "../lib/response";
import { prisma } from "../config/prisma";
import { authMiddleware } from "../middleware/auth";
import { requireRole } from "../middleware/roles";
import { DEFAULT_BOBOT } from "../services/academic.service";

export const bobotNilaiRouter = createRouter();

const bobotSchema = z
  .object({
    mataPelajaranId: z.string().uuid().nullable().optional(),
    harian: z.number().int().min(0).max(100),
    tugas: z.number().int().min(0).max(100),
    uts: z.number().int().min(0).max(100),
    uas: z.number().int().min(0).max(100),
  })
  .refine((d) => d.harian + d.tugas + d.uts + d.uas === 100, {
    message: "Total bobot HARIAN + TUGAS + UTS + UAS harus sama dengan 100",
  });

bobotNilaiRouter.get("/", authMiddleware, async (_req, res) => {
  const rows = await prisma.bobotNilai.findMany({
    include: { mapel: { select: { id: true, kode: true, nama: true } } },
    orderBy: { createdAt: "asc" },
  });
  const globalRow = rows.find((r) => r.mataPelajaranId === null);
  ok(res, {
    defaultGlobal: globalRow
      ? { harian: globalRow.harian, tugas: globalRow.tugas, uts: globalRow.uts, uas: globalRow.uas }
      : DEFAULT_BOBOT,
    items: rows,
  });
});

bobotNilaiRouter.put("/", authMiddleware, requireRole("ADMIN"), async (req, res) => {
  const parsed = bobotSchema.safeParse({
    mataPelajaranId: req.body?.mataPelajaranId || null,
    harian: Number(req.body?.harian),
    tugas: Number(req.body?.tugas),
    uts: Number(req.body?.uts),
    uas: Number(req.body?.uas),
  });
  if (!parsed.success) {
    return fail(res, 400, "VALIDATION_ERROR", parsed.error.issues[0]?.message || "Bobot nilai tidak valid");
  }

  const { mataPelajaranId, harian, tugas, uts, uas } = parsed.data;
  try {
    if (!mataPelajaranId) {
      const existingGlobal = await prisma.bobotNilai.findFirst({ where: { mataPelajaranId: null } });
      const saved = existingGlobal
        ? await prisma.bobotNilai.update({
            where: { id: existingGlobal.id },
            data: { harian, tugas, uts, uas },
          })
        : await prisma.bobotNilai.create({
            data: { mataPelajaranId: null, harian, tugas, uts, uas },
          });
      return ok(res, saved, "Bobot nilai global diperbarui");
    }

    const saved = await prisma.bobotNilai.upsert({
      where: { mataPelajaranId },
      create: { mataPelajaranId, harian, tugas, uts, uas },
      update: { harian, tugas, uts, uas },
      include: { mapel: { select: { id: true, kode: true, nama: true } } },
    });
    ok(res, saved, "Bobot nilai mata pelajaran diperbarui");
  } catch (err) {
    sendError(res, err);
  }
});
