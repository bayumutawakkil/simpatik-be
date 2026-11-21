import bcrypt from "bcryptjs";
import { createRouter, ok, fail, sendError } from "../lib/response";
import { prisma } from "../config/prisma";
import { authMiddleware } from "../middleware/auth";
import { requireRole } from "../middleware/roles";

export const usersRouter = createRouter();

usersRouter.get("/", authMiddleware, requireRole("ADMIN"), async (_req, res) => {
  const users = await prisma.user.findMany({
    where: { role: { in: ["GURU", "KEPSEK"] } },
    select: { id: true, name: true, email: true, role: true, isActive: true, createdAt: true },
  });
  ok(res, users);
});

usersRouter.post("/", authMiddleware, requireRole("ADMIN"), async (req, res) => {
  const { name, email, password, role } = req.body || {};
  if (!name || !email || !password) return fail(res, 400, "VALIDATION_ERROR", "Field wajib");
  try {
    const u = await prisma.user.create({
      data: { name, email, passwordHash: await bcrypt.hash(password, 10), role: role || "GURU" },
    });
    ok(res, { id: u.id, name: u.name, email: u.email, role: u.role }, "Created", undefined);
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
  const pw = newPassword || "password123";
  try {
    await prisma.user.update({ where: { id }, data: { passwordHash: await bcrypt.hash(pw, 10) } });
    ok(res, null, "Password direset");
  } catch (err) {
    sendError(res, err);
  }
});
