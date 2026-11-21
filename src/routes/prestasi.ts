import path from "path";
import fs from "fs";
import multer from "multer";
import { createRouter, ok, fail, sendError } from "../lib/response";
import { prisma } from "../config/prisma";
import { env } from "../config/env";
import { authMiddleware } from "../middleware/auth";
import { requireRole } from "../middleware/roles";
import { guruForUser } from "../middleware/scope";

export const prestasiRouter = createRouter();

prestasiRouter.get("/kategori", authMiddleware, (_req, res) => {
  ok(res, {
    bidang: ["SAINS", "OLAHRAGA", "SENI", "TEKNOLOGI", "BAHASA", "KEAGAMAAN"],
    tingkat: ["SEKOLAH", "KECAMATAN", "KABUPATEN", "PROVINSI", "NASIONAL", "INTERNASIONAL"],
  });
});

prestasiRouter.get("/", authMiddleware, async (req, res) => {
  const where: any = {};
  if (req.query.siswaId) where.siswaId = String(req.query.siswaId);
  if (req.query.bidang) where.bidang = String(req.query.bidang);
  if (req.query.tingkat) where.tingkat = req.query.tingkat as any;
  if (req.query.status) where.statusVerifikasi = req.query.status as any;
  const page = Number(req.query.page || 1);
  const limit = Number(req.query.limit || 20);

  const [total, data] = await Promise.all([
    prisma.prestasi.count({ where }),
    prisma.prestasi.findMany({ where, skip: (page - 1) * limit, take: limit, include: { bukti: true, siswa: true } }),
  ]);
  ok(res, data, undefined, { page, limit, total, totalPages: Math.ceil(total / limit) });
});

prestasiRouter.get("/:id", authMiddleware, async (req, res) => {
  const p = await prisma.prestasi.findUnique({ where: { id: String(req.params.id) }, include: { bukti: true, siswa: true } });
  if (!p) return fail(res, 404, "NOT_FOUND", "Tidak ditemukan");
  ok(res, p);
});

prestasiRouter.post("/", authMiddleware, requireRole("GURU", "ADMIN"), async (req: any, res) => {
  const { siswaId, judul, bidang, tingkat, peringkat, tanggalPerolehan, penyelenggara } = req.body || {};
  let guruId: string;
  if (req.user.role === "GURU") {
    const g = await guruForUser(req.user.id);
    if (!g) return fail(res, 403, "FORBIDDEN", "Profil guru tidak ditemukan");
    guruId = g.id;
  } else {
    guruId = String(req.body.guruId || req.user.id);
  }
  try {
    const p = await prisma.prestasi.create({
      data: {
        siswaId: String(siswaId),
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
  if (p.statusVerifikasi === "DIVERIFIKASI" && req.user.role !== "ADMIN") {
    return fail(res, 422, "BUSINESS_RULE", "Prestasi yang telah diverifikasi hanya boleh diubah oleh Admin");
  }
  const { judul, bidang, tingkat, peringkat, tanggalPerolehan, penyelenggara } = req.body || {};
  try {
    ok(res, await prisma.prestasi.update({
      where: { id },
      data: {
        judul,
        bidang,
        tingkat,
        peringkat,
        tanggalPerolehan: tanggalPerolehan ? new Date(tanggalPerolehan) : undefined,
        penyelenggara,
      },
    }));
  } catch (err) {
    sendError(res, err);
  }
});

prestasiRouter.patch("/:id/verifikasi", authMiddleware, requireRole("ADMIN"), async (req, res) => {
  const { status, catatanVerifikasi } = req.body || {};
  try {
    ok(res, await prisma.prestasi.update({
      where: { id: String(req.params.id) },
      data: {
        statusVerifikasi: status,
        catatanVerifikasi,
        diverifikasiOlehId: (req as any).user.id,
        diverifikasiAt: status === "DIVERIFIKASI" ? new Date() : null,
      },
    }));
  } catch (err) {
    sendError(res, err);
  }
});

prestasiRouter.delete("/:id", authMiddleware, async (req: any, res) => {
  const p = await prisma.prestasi.findUnique({ where: { id: String(req.params.id) } });
  if (!p) return fail(res, 404, "NOT_FOUND", "Tidak ditemukan");
  if (req.user.role !== "ADMIN" && p.statusVerifikasi !== "PENDING") {
    return fail(res, 403, "FORBIDDEN", "Tidak dapat menghapus prestasi yang sudah diproses");
  }
  await prisma.prestasi.delete({ where: { id: String(req.params.id) } });
  ok(res, null);
});

const uploadDir = env.UPLOAD_DIR;
try {
  if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });
} catch (e) {
  console.warn("[WARN] Gagal membuat direktori upload:", e);
}

const storage = multer.diskStorage({
  destination: uploadDir,
  filename: (_req, file, cb) => cb(null, `${Date.now()}-${Math.random().toString(36).slice(2)}${path.extname(file.originalname)}`),
});

const upload = multer({
  storage,
  limits: { fileSize: env.MAX_UPLOAD_MB * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = ["application/pdf", "image/jpeg", "image/png"];
    if (!allowed.includes(file.mimetype)) return cb(new Error("Tipe file tidak diizinkan"));
    cb(null, true);
  },
});

prestasiRouter.post("/:id/bukti", authMiddleware, upload.single("file"), async (req: any, res) => {
  const file = req.file;
  if (!file) return fail(res, 400, "VALIDATION_ERROR", "File wajib");
  try {
    const b = await prisma.buktiPrestasi.create({
      data: {
        prestasiId: String(req.params.id),
        namaFileAsli: file.originalname,
        namaFileSimpan: file.filename,
        mimeType: file.mimetype,
        ukuranByte: file.size,
        storagePath: file.path,
      },
    });
    ok(res, b, "Uploaded");
  } catch (err) {
    sendError(res, err);
  }
});

prestasiRouter.get("/:id/bukti/:buktiId", authMiddleware, async (req, res) => {
  const b = await prisma.buktiPrestasi.findUnique({ where: { id: String(req.params.buktiId) } });
  if (!b) return fail(res, 404, "NOT_FOUND", "Tidak ditemukan");
  res.sendFile(path.resolve(b.storagePath));
});

prestasiRouter.delete("/:id/bukti/:buktiId", authMiddleware, async (req, res) => {
  try {
    await prisma.buktiPrestasi.delete({ where: { id: String(req.params.buktiId) } });
    ok(res, null);
  } catch (err) {
    sendError(res, err);
  }
});
