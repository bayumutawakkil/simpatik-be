import bcrypt from "bcryptjs";
import { z } from "zod";
import { createRouter, ok, fail, sendError } from "../lib/response";
import { prisma } from "../config/prisma";
import { authMiddleware } from "../middleware/auth";
import { requireRole } from "../middleware/roles";
import { USER_PUBLIC_SELECT, passwordPolicyError } from "../security";

export const usersRouter = createRouter();

const createUserSchema = z.object({
  name: z.string().trim().min(1, "Nama wajib diisi"),
  email: z.string().trim().email("Format email tidak valid"),
  password: z.string().min(1, "Password wajib diisi"),
  role: z.enum(["ADMIN", "GURU", "KEPSEK", "ORANG_TUA"]).optional(),
  mustChangePassword: z.boolean().optional(),
});

usersRouter.get("/", authMiddleware, requireRole("ADMIN"), async (req, res) => {
  const roleFilter = req.query.role ? String(req.query.role) : undefined;
  const where: any = roleFilter
    ? { role: roleFilter }
    : { role: { in: ["GURU", "KEPSEK", "ORANG_TUA"] } };

  const users = await prisma.user.findMany({
    where,
    select: { ...USER_PUBLIC_SELECT, mustChangePassword: true, createdAt: true },
    orderBy: { createdAt: "desc" },
  });
  ok(res, users);
});

usersRouter.post("/", authMiddleware, requireRole("ADMIN"), async (req, res) => {
  const parsed = createUserSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return fail(res, 400, "VALIDATION_ERROR", parsed.error.issues[0]?.message || "Field wajib");
  }
  const { name, email, password, role, mustChangePassword } = parsed.data;
  const pwErr = passwordPolicyError(password);
  if (pwErr) return fail(res, 400, "VALIDATION_ERROR", pwErr);
  try {
    const u = await prisma.user.create({
      data: {
        name,
        email: email.toLowerCase(),
        passwordHash: await bcrypt.hash(password, 10),
        role: role || "GURU",
        mustChangePassword: Boolean(mustChangePassword),
      },
      select: { ...USER_PUBLIC_SELECT, mustChangePassword: true },
    });
    ok(res, u, "Created", undefined);
  } catch (err) {
    sendError(res, err);
  }
});

usersRouter.put("/:id", authMiddleware, requireRole("ADMIN"), async (req, res) => {
  const id = String(req.params.id);
  const { name, email, role } = req.body || {};
  try {
    const u = await prisma.user.update({ where: { id }, data: { name, email, role } });
    ok(res, { id: u.id, name: u.name, email: u.email, role: u.role });
  } catch (err) {
    sendError(res, err);
  }
});

usersRouter.patch("/:id/status", authMiddleware, requireRole("ADMIN"), async (req, res) => {
  const id = String(req.params.id);
  const { isActive } = req.body || {};
  try {
    const u = await prisma.user.update({ where: { id }, data: { isActive: !!isActive } });
    ok(res, { id: u.id, isActive: u.isActive });
  } catch (err) {
    sendError(res, err);
  }
});

usersRouter.post("/:id/reset-password", authMiddleware, requireRole("ADMIN"), async (req, res) => {
  const id = String(req.params.id);
  const { newPassword } = req.body || {};
  const pwErr = passwordPolicyError(newPassword);
  if (pwErr) return fail(res, 400, "VALIDATION_ERROR", pwErr);
  try {
    await prisma.user.update({ where: { id }, data: { passwordHash: await bcrypt.hash(String(newPassword), 10) } });
    ok(res, null, "Password direset");
  } catch (err) {
    sendError(res, err);
  }
});
