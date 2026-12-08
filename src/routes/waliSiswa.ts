import crypto from "crypto";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { createRouter, ok, fail, sendError } from "../lib/response";
import { prisma } from "../config/prisma";
import { authMiddleware } from "../middleware/auth";
import { requireRole } from "../middleware/roles";
import { USER_PUBLIC_SELECT, passwordPolicyError } from "../security";

export const waliSiswaRouter = createRouter();

const createWaliSchema = z.object({
  userId: z.string().uuid("userId tidak valid"),
  siswaId: z.string().uuid("siswaId tidak valid"),
  hubungan: z.enum(["AYAH", "IBU", "WALI"]),
  isPrimary: z.boolean().optional(),
});

const importCsvSchema = z.object({
  csv: z.string().min(1, "Konten CSV wajib diisi"),
});

function generateStrongTemporaryPassword(): string {
  // CSPRNG: menghasilkan password sementara acak yang selalu lolos passwordPolicyError
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#";
  const bytes = crypto.randomBytes(10);
  let body = "";
  for (let i = 0; i < bytes.length; i++) {
    body += chars[bytes[i] % chars.length];
  }
  const candidate = `Ortu9${body}!`;
  if (passwordPolicyError(candidate)) {
    return `Simpatik${crypto.randomBytes(4).toString("hex")}!9`;
  }
  return candidate;
}

waliSiswaRouter.post("/", authMiddleware, requireRole("ADMIN"), async (req, res) => {
  const parsed = createWaliSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return fail(res, 400, "VALIDATION_ERROR", parsed.error.issues[0]?.message || "Data wali tidak valid");
  }
  const { userId, siswaId, hubungan, isPrimary = false } = parsed.data;

  try {
    const [user, siswa] = await Promise.all([
      prisma.user.findUnique({ where: { id: userId } }),
      prisma.siswa.findUnique({ where: { id: siswaId } }),
    ]);

    if (!user || !user.isActive || user.role !== "ORANG_TUA") {
      return fail(res, 400, "VALIDATION_ERROR", "Akun pengguna harus aktif dan memiliki role ORANG_TUA");
    }
    if (!siswa || siswa.deletedAt) {
      return fail(res, 404, "NOT_FOUND", "Siswa tidak ditemukan");
    }

    const created = await prisma.waliSiswa.create({
      data: { userId, siswaId, hubungan, isPrimary },
      include: {
        user: { select: USER_PUBLIC_SELECT },
        siswa: { select: { id: true, nis: true, nama: true } },
      },
    });
    ok(res, created, "Hubungan wali siswa berhasil ditambahkan");
  } catch (err) {
    sendError(res, err);
  }
});

waliSiswaRouter.delete("/:id", authMiddleware, requireRole("ADMIN"), async (req, res) => {
  try {
    await prisma.waliSiswa.delete({ where: { id: String(req.params.id) } });
    ok(res, null, "Hubungan wali siswa dihapus");
  } catch (err) {
    sendError(res, err);
  }
});

waliSiswaRouter.post("/import-csv", authMiddleware, requireRole("ADMIN"), async (req, res) => {
  const parsed = importCsvSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return fail(res, 400, "VALIDATION_ERROR", parsed.error.issues[0]?.message || "CSV wajib diisi");
  }

  const lines = parsed.data.csv
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (!lines.length) {
    return fail(res, 400, "VALIDATION_ERROR", "CSV kosong");
  }

  // Lewati baris header jika ada
  const startIdx = lines[0].toLowerCase().includes("nis") && lines[0].toLowerCase().includes("email") ? 1 : 0;
  const berhasil: { nis: string; email: string; nama: string; hubungan: string }[] = [];
  const akunBaru: { nis: string; email: string; nama: string; hubungan: string; temporaryPassword: string }[] = [];
  const gagal: { baris: number; alasan: string }[] = [];

  for (let i = startIdx; i < lines.length; i++) {
    const cols = lines[i].split(",").map((c) => c.trim().replace(/^"|"$/g, ""));
    const [nis, nama, rawEmail, rawHubungan] = cols;
    const hubungan = (rawHubungan || "WALI").toUpperCase();

    if (!nis || !nama || !rawEmail) {
      gagal.push({ baris: i + 1, alasan: "Kolom nis, nama, dan email/username wajib diisi" });
      continue;
    }
    if (!["AYAH", "IBU", "WALI"].includes(hubungan)) {
      gagal.push({ baris: i + 1, alasan: `Hubungan tidak valid: ${hubungan} (gunakan AYAH/IBU/WALI)` });
      continue;
    }

    const email = rawEmail.includes("@") ? rawEmail.toLowerCase() : `${rawEmail.toLowerCase()}@simpatik.local`;
    const siswa = await prisma.siswa.findUnique({ where: { nis } });
    if (!siswa || siswa.deletedAt) {
      gagal.push({ baris: i + 1, alasan: `Siswa dengan NIS ${nis} tidak ditemukan` });
      continue;
    }

    try {
      let user = await prisma.user.findUnique({ where: { email } });
      if (!user) {
        const tempPassword = generateStrongTemporaryPassword();
        user = await prisma.user.create({
          data: {
            name: nama,
            email,
            passwordHash: await bcrypt.hash(tempPassword, 10),
            role: "ORANG_TUA",
            isActive: true,
            mustChangePassword: true,
          },
        });
        akunBaru.push({ nis, email, nama, hubungan, temporaryPassword: tempPassword });
      } else if (user.role !== "ORANG_TUA") {
        gagal.push({ baris: i + 1, alasan: `Email ${email} sudah terdaftar dengan role ${user.role}` });
        continue;
      }

      await prisma.waliSiswa.upsert({
        where: { userId_siswaId: { userId: user.id, siswaId: siswa.id } },
        create: { userId: user.id, siswaId: siswa.id, hubungan: hubungan as any, isPrimary: false },
        update: { hubungan: hubungan as any },
      });

      berhasil.push({ nis, email, nama, hubungan });
    } catch (err: any) {
      gagal.push({ baris: i + 1, alasan: err?.message || "Gagal memproses baris" });
    }
  }

  ok(res, { totalDiproses: lines.length - startIdx, berhasil, akunBaru, gagal });
});
