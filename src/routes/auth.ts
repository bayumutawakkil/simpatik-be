import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { createRouter, ok, fail } from "../lib/response";
import { env } from "../config/env";
import { prisma } from "../config/prisma";
import { authMiddleware } from "../middleware/auth";
import { loginLimiter, passwordPolicyError } from "../security";

export const authRouter = createRouter();

const loginSchema = z
  .object({
    email: z.string().trim().optional(),
    username: z.string().trim().optional(),
    password: z.string().min(1, "Username/email dan password wajib diisi"),
  })
  .refine((data) => Boolean((data.email || data.username || "").trim()), {
    message: "Username/email dan password wajib diisi",
  });

const changePasswordSchema = z.object({
  oldPassword: z.string().min(1, "Field wajib"),
  newPassword: z.string().min(1, "Field wajib"),
});

authRouter.post("/login", loginLimiter, async (req, res) => {
  const parsed = loginSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return fail(res, 400, "VALIDATION_ERROR", parsed.error.issues[0]?.message || "Username/email dan password wajib diisi");
  }

  const identifier = String(parsed.data.email || parsed.data.username || "").trim().toLowerCase();
  const password = parsed.data.password;

  const user = await prisma.user.findFirst({
    where: {
      OR: [
        { email: identifier },
        { email: `${identifier}@simpatik.test` },
        { email: `${identifier}@simpatik.local` },
      ],
    },
  });

  if (!user || !user.isActive) return fail(res, 401, "INVALID_CREDENTIALS", "Email atau password salah");

  const okp = await bcrypt.compare(password, user.passwordHash);
  if (!okp) return fail(res, 401, "INVALID_CREDENTIALS", "Email atau password salah");

  try {
    await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
  } catch {
    // Abaikan kegagalan update timestamp di lingkungan mock tanpa stub user.update
  }

  const token = jwt.sign({ userId: user.id, role: user.role }, env.JWT_SECRET, {
    algorithm: "HS256",
    expiresIn: env.JWT_EXPIRES_IN,
  } as any);
  ok(res, {
    accessToken: token,
    user: {
      id: user.id,
      name: user.name,
      role: user.role,
      email: user.email,
      mustChangePassword: Boolean(user.mustChangePassword),
    },
  });
});

authRouter.post("/logout", authMiddleware, (_req, res) => ok(res, null, "Logout berhasil"));

authRouter.get("/me", authMiddleware, (req: any, res) => {
  ok(res, {
    id: req.user.id,
    name: req.user.name,
    role: req.user.role,
    email: req.user.email,
    mustChangePassword: Boolean(req.user.mustChangePassword),
  });
});

authRouter.put("/change-password", authMiddleware, async (req: any, res) => {
  const parsed = changePasswordSchema.safeParse(req.body || {});
  if (!parsed.success) return fail(res, 400, "VALIDATION_ERROR", "Field wajib");
  const { oldPassword, newPassword } = parsed.data;
  const pwErr = passwordPolicyError(newPassword);
  if (pwErr) return fail(res, 400, "VALIDATION_ERROR", pwErr);

  const u = await prisma.user.findUnique({ where: { id: req.user.id } });
  if (!u || !(await bcrypt.compare(oldPassword, u.passwordHash))) return fail(res, 400, "VALIDATION_ERROR", "Password lama salah");
  await prisma.user.update({
    where: { id: u.id },
    data: { passwordHash: await bcrypt.hash(newPassword, 10), mustChangePassword: false },
  });
  ok(res, null, "Password berhasil diubah");
});
