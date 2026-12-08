import { createRouter, ok, fail, sendError } from "../lib/response";
import { prisma } from "../config/prisma";
import { authMiddleware } from "../middleware/auth";
import { requireRole } from "../middleware/roles";
import { guruClassScope, guruCanAccessSiswa } from "../middleware/scope";
import { USER_PUBLIC_SELECT } from "../security";

export const siswaRouter = createRouter();

siswaRouter.get("/", authMiddleware, async (req: any, res) => {
  const page = Number(req.query.page || 1);
  const limit = Number(req.query.limit || 20);
  const search = String(req.query.search || req.query.q || "");
  const kelasId = req.query.kelasId ? String(req.query.kelasId) : undefined;
  const where: any = { deletedAt: null };
  if (search) where.OR = [{ nama: { contains: search } }, { nis: { contains: search } }];

  // Scoping guru yang konsisten (wali kelas + penugasan)
  if (req.user.role === "GURU") {
    const scope = await guruClassScope(req.user.id);
    if (!scope) return fail(res, 403, "FORBIDDEN", "Profil guru tidak ditemukan untuk akun ini");

    if (kelasId) {
      if (scope.kelasIds !== "all" && !scope.kelasIds.includes(kelasId)) {
        return fail(res, 403, "FORBIDDEN", "Anda tidak memiliki akses ke kelas ini");
      }
      where.kelasId = kelasId;
    } else {
      if (scope.kelasIds !== "all") {
        where.kelasId = { in: scope.kelasIds };
      }
    }
  } else if (kelasId) {
    where.kelasId = kelasId;
  }

  const [total, data] = await Promise.all([
    prisma.siswa.count({ where }),
    prisma.siswa.findMany({ where, skip: (page - 1) * limit, take: limit, include: { kelas: true } }),
  ]);
  ok(res, data, undefined, { page, limit, total, totalPages: Math.ceil(total / limit) });
});

siswaRouter.get("/search", authMiddleware, async (req: any, res) => {
  const q = String(req.query.q || "");
  const where: any = { deletedAt: null, OR: [{ nama: { contains: q } }, { nis: { contains: q } }] };

  if (req.user.role === "GURU") {
    const scope = await guruClassScope(req.user.id);
    if (!scope) return fail(res, 403, "FORBIDDEN", "Profil guru tidak ditemukan");
    if (scope.kelasIds !== "all") {
      where.kelasId = { in: scope.kelasIds };
    }
  }

  ok(res, await prisma.siswa.findMany({ where, take: 20 }));
});

siswaRouter.get("/:id/wali", authMiddleware, requireRole("ADMIN"), async (req, res) => {
  const siswaId = String(req.params.id);
  const siswa = await prisma.siswa.findUnique({ where: { id: siswaId }, select: { id: true, deletedAt: true } });
  if (!siswa || siswa.deletedAt) return fail(res, 404, "NOT_FOUND", "Siswa tidak ditemukan");

  const list = await prisma.waliSiswa.findMany({
    where: { siswaId },
    include: { user: { select: USER_PUBLIC_SELECT } },
    orderBy: { createdAt: "asc" },
  });
  ok(res, list);
});

siswaRouter.get("/:id", authMiddleware, async (req: any, res) => {
  const s = await prisma.siswa.findUnique({ where: { id: String(req.params.id) }, include: { kelas: true } });
  if (!s || s.deletedAt) return fail(res, 404, "NOT_FOUND", "Siswa tidak ditemukan");

  if (req.user.role === "GURU") {
    const allowed = await guruCanAccessSiswa(req.user, s.id);
    if (!allowed) return fail(res, 403, "FORBIDDEN", "Bukan tanggung jawab Anda");
  }

  ok(res, s);
});

siswaRouter.post("/", authMiddleware, requireRole("ADMIN"), async (req, res) => {
  const { nis, nama, jenisKelamin, tanggalLahir, alamat, namaOrangTua, noTelepon, kelasId } = req.body || {};
  try {
    const s = await prisma.siswa.create({
      data: {
        nis,
        nama,
        jenisKelamin: jenisKelamin || "LAKI_LAKI",
        tanggalLahir: new Date(tanggalLahir),
        alamat,
        namaOrangTua,
        noTelepon,
        kelasId: kelasId ? String(kelasId) : null,
      },
    });
    ok(res, s, "Created");
  } catch (err) {
    sendError(res, err);
  }
});

siswaRouter.put("/:id", authMiddleware, requireRole("ADMIN"), async (req, res) => {
  const id = String(req.params.id);
  const { nis, nama, jenisKelamin, tanggalLahir, alamat, namaOrangTua, noTelepon, kelasId } = req.body || {};
  try {
    const s = await prisma.siswa.update({
      where: { id },
      data: {
        nis,
        nama,
        jenisKelamin,
        tanggalLahir: tanggalLahir ? new Date(tanggalLahir) : undefined,
        alamat,
        namaOrangTua,
        noTelepon,
        kelasId: kelasId !== undefined ? (kelasId ? String(kelasId) : null) : undefined,
      },
    });
    ok(res, s);
  } catch (err) {
    sendError(res, err);
  }
});

siswaRouter.delete("/:id", authMiddleware, requireRole("ADMIN"), async (req, res) => {
  try {
    await prisma.siswa.update({ where: { id: String(req.params.id) }, data: { deletedAt: new Date() } });
    ok(res, null);
  } catch (err) {
    sendError(res, err);
  }
});
