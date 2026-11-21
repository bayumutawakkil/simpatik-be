import { createRouter, ok } from "../lib/response";
import { prisma } from "../config/prisma";
import { env } from "../config/env";
import { authMiddleware } from "../middleware/auth";
import { requireRole } from "../middleware/roles";

export const pengaturanRouter = createRouter();

pengaturanRouter.get("/ambang-kehadiran", authMiddleware, requireRole("ADMIN"), async (_req, res) => {
  const r = await prisma.pengaturanSistem.findUnique({ where: { kunci: "ATTENDANCE_THRESHOLD" } });
  ok(res, { value: r ? Number(r.nilai) : env.ATTENDANCE_THRESHOLD });
});

pengaturanRouter.put("/ambang-kehadiran", authMiddleware, requireRole("ADMIN"), async (req, res) => {
  const { value } = req.body || {};
  await prisma.pengaturanSistem.upsert({
    where: { kunci: "ATTENDANCE_THRESHOLD" },
    create: { kunci: "ATTENDANCE_THRESHOLD", nilai: String(value) },
    update: { nilai: String(value) },
  });
  ok(res, { value });
});
