import bcrypt from "bcryptjs";
import { createRouter, ok, fail, sendError } from "../lib/response";
import { prisma } from "../config/prisma";
import { authMiddleware } from "../middleware/auth";
import { requireRole } from "../middleware/roles";
import { USER_PUBLIC_SELECT, passwordPolicyError } from "../security";

export const guruRouter = createRouter();

guruRouter.get("/", authMiddleware, async (req, res) => {
  const search = String(req.query.search || "");
  const page = Number(req.query.page || 1);
  const limit = Number(req.query.limit || 20);
  const where: any = { deletedAt: null };
  if (search) where.OR = [{ nama: { contains: search } }, { nip: { contains: search } }];
  const [total, data] = await Promise.all([
    prisma.guru.count({ where }),
    prisma.guru.findMany({
      where,
      skip: (page - 1) * limit,
      take: limit,
      include: {
        user: { select: { id: true, name: true, email: true, role: true, isActive: true } },
        penugasan: { include: { kelas: true, mapel: true } },
        kelasWali: true,
      },
    }),
  ]);
  ok(res, data, undefined, { page, limit, total, totalPages: Math.ceil(total / limit) });
});

guruRouter.get("/:id", authMiddleware, async (req, res) => {
  const g = await prisma.guru.findUnique({
    where: { id: String(req.params.id) },
    include: { penugasan: { include: { kelas: true, mapel: true } }, user: { select: USER_PUBLIC_SELECT } },
  });
  if (!g || g.deletedAt) return fail(res, 404, "NOT_FOUND", "Guru tidak ditemukan");
  ok(res, g);
});

guruRouter.post("/", authMiddleware, requireRole("ADMIN"), async (req, res) => {
  const { nip, nama, alamat, noTelepon, email, password } = req.body || {};
  if (email) {
    const pwErr = passwordPolicyError(password);
    if (pwErr) return fail(res, 400, "VALIDATION_ERROR", pwErr);
  }
  try {
    const g = await prisma.$transaction(async (tx) => {
      let userId: string | undefined;
      if (email) {
        const user = await tx.user.create({
          data: { name: nama, email, passwordHash: await bcrypt.hash(String(password), 10), role: "GURU" },
        });
        userId = user.id;
      }
      return tx.guru.create({
        data: { nip, nama, alamat, noTelepon, userId },
        include: { user: { select: USER_PUBLIC_SELECT } },
      });
    });
    ok(res, g, "Created");
  } catch (err) {
    sendError(res, err);
  }
});

guruRouter.put("/:id", authMiddleware, requireRole("ADMIN"), async (req, res) => {
  const { nip, nama, alamat, noTelepon } = req.body || {};
  try {
    const g = await prisma.guru.update({ where: { id: String(req.params.id) }, data: { nip, nama, alamat, noTelepon } });
    ok(res, g);
  } catch (err) {
    sendError(res, err);
  }
});

guruRouter.delete("/:id", authMiddleware, requireRole("ADMIN"), async (req, res) => {
  const id = String(req.params.id);
  const g = await prisma.guru.findUnique({ where: { id }, include: { kelasWali: true, penugasan: true } });
  if (g?.kelasWali?.length || g?.penugasan?.length) {
    return fail(res, 422, "BUSINESS_RULE", "Guru masih memiliki penugasan aktif atau terdaftar sebagai wali kelas");
  }
  await prisma.guru.update({ where: { id }, data: { deletedAt: new Date() } });
  ok(res, null);
});

guruRouter.get("/:id/penugasan", authMiddleware, async (req, res) => {
  ok(res, await prisma.penugasanGuru.findMany({ where: { guruId: String(req.params.id) }, include: { kelas: true, mapel: true } }));
});

guruRouter.put("/:id/penugasan", authMiddleware, requireRole("ADMIN"), async (req, res) => {
  const guruId = String(req.params.id);
  const { penugasan } = req.body || {}; // array of {kelasId?: string|null, mataPelajaranId: string}
  await prisma.penugasanGuru.deleteMany({ where: { guruId } });
  if (Array.isArray(penugasan)) {
    for (const p of penugasan) {
      if (!p.mataPelajaranId) return fail(res, 400, "VALIDATION_ERROR", "Mata pelajaran wajib dipilih");
      await prisma.penugasanGuru.create({
        data: {
          guruId,
          kelasId: p.kelasId ? String(p.kelasId) : null,
          mataPelajaranId: String(p.mataPelajaranId),
        },
      });
    }
  }
  ok(res, await prisma.penugasanGuru.findMany({ where: { guruId } }));
});
