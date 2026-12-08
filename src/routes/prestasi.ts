import path from "path";
import multer from "multer";
import { createRouter, ok, fail, sendError } from "../lib/response";
import { prisma } from "../config/prisma";
import { env } from "../config/env";
import { authMiddleware } from "../middleware/auth";
import { requireRole } from "../middleware/roles";
import { guruForUser, guruClassScope, guruCanAccessSiswa, resolveGuruIdForAdmin } from "../middleware/scope";
import { getStorageService } from "../services/storage.service";
import { getActiveSemester } from "../services/academic.service";
import { NotificationService } from "../services/notification.service";

export const prestasiRouter = createRouter();

prestasiRouter.get("/kategori", authMiddleware, (_req, res) => {
  ok(res, {
    bidang: ["SAINS", "OLAHRAGA", "SENI", "TEKNOLOGI", "BAHASA", "KEAGAMAAN"],
    tingkat: ["SEKOLAH", "KECAMATAN", "KABUPATEN", "PROVINSI", "NASIONAL", "INTERNASIONAL"],
  });
});

prestasiRouter.get("/", authMiddleware, async (req: any, res) => {
  const where: any = {};
  const siswaId = req.query.siswaId ? String(req.query.siswaId) : undefined;
  if (req.query.bidang) where.bidang = String(req.query.bidang);
  if (req.query.tingkat) where.tingkat = req.query.tingkat as any;
  if (req.query.status) where.statusVerifikasi = req.query.status as any;
  if (req.query.semesterId) where.semesterId = String(req.query.semesterId);
  const page = Number(req.query.page || 1);
  const limit = Number(req.query.limit || 20);

  if (req.user.role === "GURU") {
    if (siswaId) {
      const allowed = await guruCanAccessSiswa(req.user, siswaId);
      if (!allowed) return fail(res, 403, "FORBIDDEN", "Anda tidak memiliki akses ke prestasi siswa ini");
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

  const [total, data] = await Promise.all([
    prisma.prestasi.count({ where }),
    prisma.prestasi.findMany({ where, skip: (page - 1) * limit, take: limit, include: { bukti: true, siswa: true } }),
  ]);
  ok(res, data, undefined, { page, limit, total, totalPages: Math.ceil(total / limit) });
});

prestasiRouter.get("/:id", authMiddleware, async (req: any, res) => {
  const p = await prisma.prestasi.findUnique({ where: { id: String(req.params.id) }, include: { bukti: true, siswa: true } });
  if (!p) return fail(res, 404, "NOT_FOUND", "Tidak ditemukan");

  if (req.user.role === "GURU") {
    const allowed = await guruCanAccessSiswa(req.user, p.siswaId);
    if (!allowed) return fail(res, 403, "FORBIDDEN", "Anda tidak memiliki akses ke data prestasi siswa ini");
  }

  ok(res, p);
});

prestasiRouter.post("/", authMiddleware, requireRole("GURU", "ADMIN"), async (req: any, res) => {
  const { siswaId, semesterId, judul, bidang, tingkat, peringkat, tanggalPerolehan, penyelenggara } = req.body || {};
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
    const p = await prisma.prestasi.create({
      data: {
        siswaId: String(siswaId),
        semesterId: semesterId ? String(semesterId) : activeSem?.id,
        judul,
        bidang,
        tingkat,
        peringkat,
        tanggalPerolehan: new Date(tanggalPerolehan),
        penyelenggara,
        dicatatOlehId: guruId,
        statusVerifikasi: "PENDING",
      },
    });
    ok(res, p, "Created");
  } catch (err) {
    sendError(res, err);
  }
});

prestasiRouter.put("/:id", authMiddleware, requireRole("GURU", "ADMIN"), async (req: any, res) => {
  const id = String(req.params.id);
  const p = await prisma.prestasi.findUnique({ where: { id } });
  if (!p) return fail(res, 404, "NOT_FOUND", "Tidak ditemukan");
  if (req.user.role === "GURU") {
    const g = await guruForUser(req.user.id);
    const allowed = await guruCanAccessSiswa(req.user, p.siswaId);
    if (!g || p.dicatatOlehId !== g.id || !allowed) {
      return fail(res, 403, "FORBIDDEN", "Anda tidak memiliki akses untuk mengubah prestasi ini");
    }
  }
  if (p.statusVerifikasi === "DIVERIFIKASI" && req.user.role !== "ADMIN") {
    return fail(res, 422, "BUSINESS_RULE", "Prestasi yang telah diverifikasi hanya boleh diubah oleh Admin");
  }
  const { judul, bidang, tingkat, peringkat, tanggalPerolehan, penyelenggara } = req.body || {};
  try {
    ok(
      res,
      await prisma.prestasi.update({
        where: { id },
        data: {
          judul,
          bidang,
          tingkat,
          peringkat,
          tanggalPerolehan: tanggalPerolehan ? new Date(tanggalPerolehan) : undefined,
          penyelenggara,
        },
      })
    );
  } catch (err) {
    sendError(res, err);
  }
});

prestasiRouter.patch("/:id/verifikasi", authMiddleware, requireRole("ADMIN"), async (req, res) => {
  const { status, catatanVerifikasi } = req.body || {};
  try {
    const updated = await prisma.prestasi.update({
      where: { id: String(req.params.id) },
      data: {
        statusVerifikasi: status,
        catatanVerifikasi,
        diverifikasiOlehId: (req as any).user.id,
        diverifikasiAt: status === "DIVERIFIKASI" ? new Date() : null,
      },
    });
    ok(res, updated);
    if (status === "DIVERIFIKASI") {
      void NotificationService.notifyParentsOfSiswa(updated.siswaId, "PRESTASI_TERVERIFIKASI", {
        judul: "Prestasi Siswa Diverifikasi",
        isi: `Prestasi "${updated.judul}" (${updated.tingkat}) telah diverifikasi sekolah.`,
      }).catch(() => {});
    }
  } catch (err) {
    sendError(res, err);
  }
});

prestasiRouter.delete("/:id", authMiddleware, requireRole("GURU", "ADMIN"), async (req: any, res) => {
  const p = await prisma.prestasi.findUnique({ where: { id: String(req.params.id) } });
  if (!p) return fail(res, 404, "NOT_FOUND", "Tidak ditemukan");
  if (req.user.role === "GURU") {
    const g = await guruForUser(req.user.id);
    if (!g || p.dicatatOlehId !== g.id) {
      return fail(res, 403, "FORBIDDEN", "Anda tidak berhak menghapus prestasi ini");
    }
  }
  if (req.user.role !== "ADMIN" && p.statusVerifikasi !== "PENDING") {
    return fail(res, 403, "FORBIDDEN", "Tidak dapat menghapus prestasi yang sudah diproses");
  }
  await prisma.prestasi.delete({ where: { id: String(req.params.id) } });
  ok(res, null);
});

// Multer memory storage agar kompatibel dengan Local dan Object Storage Driver
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: env.MAX_UPLOAD_MB * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = ["application/pdf", "image/jpeg", "image/png"];
    if (!allowed.includes(file.mimetype)) return cb(new Error("Tipe file tidak diizinkan"));
    cb(null, true);
  },
});

prestasiRouter.post("/:id/bukti", authMiddleware, requireRole("GURU", "ADMIN"), upload.single("file"), async (req: any, res) => {
  const file = req.file;
  if (!file) return fail(res, 400, "VALIDATION_ERROR", "File wajib");

  const prestasi = await prisma.prestasi.findUnique({ where: { id: String(req.params.id) } });
  if (!prestasi) return fail(res, 404, "NOT_FOUND", "Prestasi tidak ditemukan");

  if (req.user.role === "GURU") {
    const allowed = await guruCanAccessSiswa(req.user, prestasi.siswaId);
    if (!allowed) return fail(res, 403, "FORBIDDEN", "Anda tidak memiliki akses ke prestasi siswa ini");
  }

  try {
    const storageService = getStorageService();
    const saved = await storageService.save(file);

    const b = await prisma.buktiPrestasi.create({
      data: {
        prestasiId: String(req.params.id),
        namaFileAsli: file.originalname,
        namaFileSimpan: saved.filename,
        mimeType: file.mimetype,
        ukuranByte: file.size,
        storagePath: saved.storagePath,
      },
    });
    ok(res, b, "Uploaded");
  } catch (err) {
    sendError(res, err);
  }
});

prestasiRouter.get("/:id/bukti/:buktiId", authMiddleware, async (req: any, res) => {
  const b = await prisma.buktiPrestasi.findUnique({
    where: { id: String(req.params.buktiId) },
    include: { prestasi: true },
  });
  if (!b || b.prestasiId !== String(req.params.id)) return fail(res, 404, "NOT_FOUND", "Tidak ditemukan");

  if (req.user.role === "GURU") {
    const allowed = await guruCanAccessSiswa(req.user, b.prestasi.siswaId);
    if (!allowed) return fail(res, 403, "FORBIDDEN", "Anda tidak memiliki akses ke berkas ini");
  }

  try {
    const storageService = getStorageService();
    const result = await storageService.get(b.storagePath);
    if (result.localPath) {
      res.sendFile(result.localPath);
    } else if (result.buffer) {
      res.setHeader("Content-Type", result.contentType || b.mimeType);
      res.send(result.buffer);
    } else {
      fail(res, 404, "NOT_FOUND", "Berkas fisik tidak ditemukan");
    }
  } catch (err: any) {
    fail(res, 404, "NOT_FOUND", err.message || "Berkas tidak ditemukan");
  }
});

prestasiRouter.delete("/:id/bukti/:buktiId", authMiddleware, requireRole("GURU", "ADMIN"), async (req: any, res) => {
  const b = await prisma.buktiPrestasi.findUnique({
    where: { id: String(req.params.buktiId) },
    include: { prestasi: true },
  });
  if (!b || b.prestasiId !== String(req.params.id)) return fail(res, 404, "NOT_FOUND", "Tidak ditemukan");

  if (req.user.role === "GURU") {
    const allowed = await guruCanAccessSiswa(req.user, b.prestasi.siswaId);
    if (!allowed) return fail(res, 403, "FORBIDDEN", "Anda tidak berhak menghapus berkas ini");
  }

  try {
    const storageService = getStorageService();
    await storageService.delete(b.storagePath);
    await prisma.buktiPrestasi.delete({ where: { id: String(req.params.buktiId) } });
    ok(res, null);
  } catch (err) {
    sendError(res, err);
  }
});
