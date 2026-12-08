import jwt from "jsonwebtoken";
import { env } from "../config/env";
import { prisma } from "../config/prisma";
import { fail } from "../lib/response";

export function authMiddleware(req: any, res: any, next: any) {
  const h = req.headers.authorization;
  if (!h || !h.startsWith("Bearer ")) return fail(res, 401, "UNAUTHORIZED", "Token tidak ditemukan");
  try {
    const payload: any = jwt.verify(h.slice(7), env.JWT_SECRET, { algorithms: ["HS256"] });
    if (payload?.userId) {
      prisma.user.findUnique({ where: { id: String(payload.userId) } }).then((u) => {
        if (!u || !u.isActive) return fail(res, 401, "UNAUTHORIZED", "Akun tidak aktif");
        req.user = u;
        const fullPath = (req.baseUrl || "") + req.path;
        const isPasswordChange = req.method === "PUT" && (fullPath === "/api/auth/change-password" || req.path === "/change-password");
        const isLogout = req.method === "POST" && (fullPath === "/api/auth/logout" || req.path === "/logout");
        const isMe = req.method === "GET" && (fullPath === "/api/auth/me" || req.path === "/me");

        if (u.mustChangePassword && !isPasswordChange && !isLogout && !isMe) {
          return fail(res, 403, "PASSWORD_CHANGE_REQUIRED", "Anda wajib mengganti password sebelum melanjutkan");
        }

        if (u.role === "KEPSEK") {
          const isAllowedRead =
            req.method === "GET" &&
            /^\/api\/(guru|siswa|kelas|mata-pelajaran|nilai|kehadiran|prestasi|catatan-perkembangan|monitoring|dashboard|laporan|tahun-ajaran|semester|riwayat-kelas|bobot-nilai|tahfidz)(\/|$)/.test(
              fullPath
            );
          if (!isPasswordChange && !isLogout && !isAllowedRead && !isMe) {
            return fail(res, 403, "FORBIDDEN", "Kepala sekolah hanya memiliki akses baca data akademik dan laporan");
          }
        }

        if (u.role === "ORANG_TUA") {
          const isOrtuRead = req.method === "GET" && /^\/api\/ortu(\/|$)/.test(fullPath);
          const isNotif =
            ((req.method === "GET" || req.method === "PATCH") && /^\/api\/notifikasi(\/|$)/.test(fullPath)) ||
            (req.method === "PUT" && fullPath === "/api/notifikasi/preferensi");
          if (!isMe && !isLogout && !isPasswordChange && !isOrtuRead && !isNotif) {
            return fail(res, 403, "FORBIDDEN", "Akses ditolak");
          }
        }
        next();
      }).catch(() => fail(res, 401, "UNAUTHORIZED", "Token invalid"));
    } else fail(res, 401, "UNAUTHORIZED", "Token invalid");
  } catch {
    fail(res, 401, "UNAUTHORIZED", "Token invalid");
  }
}
