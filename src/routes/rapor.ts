import { createRouter, ok, fail, sendError } from "../lib/response";
import { prisma } from "../config/prisma";
import { authMiddleware } from "../middleware/auth";
import { requireRole } from "../middleware/roles";
import { guruForUser } from "../middleware/scope";
import { NotificationService } from "../services/notification.service";

export const raporRouter = createRouter();

raporRouter.post("/:siswaId/:semesterId/terbitkan", authMiddleware, requireRole("ADMIN", "GURU"), async (req: any, res) => {
  const siswaId = String(req.params.siswaId);
  const semesterId = String(req.params.semesterId);

  try {
    const [siswa, semester] = await Promise.all([
      prisma.siswa.findUnique({
        where: { id: siswaId },
        include: { kelas: true },
      }),
      prisma.semester.findUnique({ where: { id: semesterId } }),
    ]);

    if (!siswa || siswa.deletedAt || !siswa.kelasId) {
      return fail(res, 404, "NOT_FOUND", "Siswa atau kelas siswa tidak ditemukan");
    }
    if (!semester) {
      return fail(res, 404, "NOT_FOUND", "Semester tidak ditemukan");
    }

    if (req.user.role === "GURU") {
      const g = await guruForUser(req.user.id);
      if (!g || siswa.kelas?.waliKelasId !== g.id) {
        return fail(res, 403, "FORBIDDEN", "Hanya wali kelas atau admin yang berhak menerbitkan rapor siswa");
      }
    }

    const record = await prisma.riwayatKelasSiswa.upsert({
      where: { siswaId_semesterId: { siswaId, semesterId } },
      create: {
        siswaId,
        kelasId: siswa.kelasId,
        semesterId,
        raporTerbitAt: new Date(),
      },
      update: {
        raporTerbitAt: new Date(),
      },
    });

    ok(res, record, "Rapor berhasil diterbitkan");

    void NotificationService.notifyParentsOfSiswa(siswaId, "RAPOR_TERBIT", {
      judul: "Rapor Semester Telah Diterbitkan",
      isi: `Rapor resmi untuk ${siswa.nama} telah diterbitkan dan siap diunduh di Portal Orang Tua.`,
    }).catch(() => {});
  } catch (err) {
    sendError(res, err);
  }
});
