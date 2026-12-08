import { z } from "zod";
import { createRouter, ok, fail, sendError } from "../lib/response";
import { prisma } from "../config/prisma";
import { authMiddleware } from "../middleware/auth";
import { requireRole } from "../middleware/roles";
import { guruCanAccessKelas, guruCanAccessSiswa, guruClassScope } from "../middleware/scope";

export const riwayatKelasRouter = createRouter();

const querySchema = z.object({
  siswaId: z.string().uuid().optional(),
  kelasId: z.string().uuid().optional(),
  semesterId: z.string().uuid().optional(),
});

const naikKelasSchema = z.object({
  siswaIds: z.array(z.string().uuid("siswaId harus UUID")).min(1, "Minimal 1 siswa dipilih"),
  targetKelasId: z.string().uuid("targetKelasId tidak valid"),
  targetSemesterId: z.string().uuid("targetSemesterId tidak valid"),
});

riwayatKelasRouter.get("/", authMiddleware, async (req: any, res) => {
  const parsed = querySchema.safeParse(req.query || {});
  if (!parsed.success) {
    return fail(res, 400, "VALIDATION_ERROR", parsed.error.issues[0]?.message || "Filter tidak valid");
  }
  const { siswaId, kelasId, semesterId } = parsed.data;
  const where: any = {};

  if (req.user.role === "GURU") {
    if (siswaId) {
      const allowed = await guruCanAccessSiswa(req.user, siswaId);
      if (!allowed) return fail(res, 403, "FORBIDDEN", "Anda tidak memiliki akses ke riwayat siswa ini");
      where.siswaId = siswaId;
    } else if (kelasId) {
      const allowed = await guruCanAccessKelas(req.user, kelasId);
      if (!allowed) return fail(res, 403, "FORBIDDEN", "Anda tidak memiliki akses ke kelas ini");
      where.kelasId = kelasId;
    } else {
      const scope = await guruClassScope(req.user.id);
      if (!scope) return fail(res, 403, "FORBIDDEN", "Profil guru tidak ditemukan");
      if (scope.kelasIds !== "all") {
        where.kelasId = { in: scope.kelasIds };
      }
    }
  } else {
    if (siswaId) where.siswaId = siswaId;
    if (kelasId) where.kelasId = kelasId;
  }

  if (semesterId) where.semesterId = semesterId;

  const data = await prisma.riwayatKelasSiswa.findMany({
    where,
    include: {
      siswa: { select: { id: true, nis: true, nama: true } },
      kelas: { select: { id: true, nama: true, tingkat: true, tahunAjaran: true } },
      semester: { include: { tahunAjaran: true } },
    },
    orderBy: { createdAt: "desc" },
  });
  ok(res, data);
});

riwayatKelasRouter.post("/naik-kelas", authMiddleware, requireRole("ADMIN"), async (req, res) => {
  const parsed = naikKelasSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return fail(res, 400, "VALIDATION_ERROR", parsed.error.issues[0]?.message || "Data naik kelas tidak valid");
  }
  const { siswaIds, targetKelasId, targetSemesterId } = parsed.data;

  try {
    const [targetKelas, targetSemester] = await Promise.all([
      prisma.kelas.findUnique({ where: { id: targetKelasId } }),
      prisma.semester.findUnique({ where: { id: targetSemesterId } }),
    ]);

    if (!targetKelas || targetKelas.deletedAt) {
      return fail(res, 404, "NOT_FOUND", "Kelas tujuan tidak ditemukan");
    }
    if (!targetSemester) {
      return fail(res, 404, "NOT_FOUND", "Semester tujuan tidak ditemukan");
    }

    const result = await prisma.$transaction(async (tx) => {
      const uniqueSiswaIds = [...new Set(siswaIds)];
      const records = [];
      for (const sId of uniqueSiswaIds) {
        const rec = await tx.riwayatKelasSiswa.upsert({
          where: { siswaId_semesterId: { siswaId: sId, semesterId: targetSemesterId } },
          create: { siswaId: sId, kelasId: targetKelasId, semesterId: targetSemesterId },
          update: { kelasId: targetKelasId },
        });
        records.push(rec);
      }

      await tx.siswa.updateMany({
        where: { id: { in: uniqueSiswaIds }, deletedAt: null },
        data: { kelasId: targetKelasId },
      });

      return records;
    });

    ok(res, { totalDipindahkan: result.length, targetKelasId, targetSemesterId }, "Proses naik kelas berhasil");
  } catch (err) {
    sendError(res, err);
  }
});
