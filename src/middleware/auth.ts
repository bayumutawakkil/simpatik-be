import jwt from "jsonwebtoken";
import { env } from "../config/env";
import { prisma } from "../config/prisma";
import { fail } from "../lib/response";

export function authMiddleware(req: any, res: any, next: any) {
  const h = req.headers.authorization;
  if (!h || !h.startsWith("Bearer ")) return fail(res, 401, "UNAUTHORIZED", "Token tidak ditemukan");
  try {
    const payload: any = jwt.verify(h.slice(7), env.JWT_SECRET);
    if (payload?.userId) {
      prisma.user.findUnique({ where: { id: String(payload.userId) } }).then((u) => {
        if (!u || !u.isActive) return fail(res, 401, "UNAUTHORIZED", "Akun tidak aktif");
        req.user = u;
        if (u.role === "KEPSEK") {
          const fullPath = (req.baseUrl || "") + req.path;
          const isPasswordChange = req.method === "PUT" && (fullPath === "/api/auth/change-password" || req.path === "/change-password");
          const isAllowedRead = req.method === "GET" && /^\/api\/(guru|siswa|nilai|prestasi|laporan)(\/|$)/.test(fullPath);
          if (!isPasswordChange && !isAllowedRead && fullPath !== "/api/auth/me" && req.path !== "/me") {
            return fail(res, 403, "FORBIDDEN", "Kepala sekolah hanya memiliki akses baca data guru, siswa, nilai, prestasi, dan laporan");
          }
        }
        next();
      }).catch(() => fail(res, 401, "UNAUTHORIZED", "Token invalid"));
    } else fail(res, 401, "UNAUTHORIZED", "Token invalid");
  } catch {
    fail(res, 401, "UNAUTHORIZED", "Token invalid");
  }
}
