import { prisma } from "../config/prisma";
import { fail } from "../lib/response";

export function requireParentRole(req: any, res: any, next: any) {
  if (!req.user || req.user.role !== "ORANG_TUA") {
    return fail(res, 403, "FORBIDDEN", "Akses ditolak");
  }
  next();
}

export function requireParentOf(param = "siswaId") {
  return async (req: any, res: any, next: any) => {
    if (!req.user || req.user.role !== "ORANG_TUA") {
      return fail(res, 403, "FORBIDDEN", "Akses ditolak");
    }

    const siswaId = String(req.params?.[param] || "");
    if (!siswaId) {
      return fail(res, 403, "FORBIDDEN", "Akses ditolak");
    }

    const relasi = await prisma.waliSiswa.findFirst({
      where: {
        userId: req.user.id,
        siswaId,
        siswa: { deletedAt: null },
      },
      select: { id: true },
    });

    if (!relasi) {
      return fail(res, 403, "FORBIDDEN", "Akses ditolak");
    }

    const endpoint = `${req.method} ${(req.baseUrl || "") + req.path}`.slice(0, 200);
    await prisma.aksesOrtuLog
      .create({
        data: {
          userId: req.user.id,
          siswaId,
          endpoint,
        },
      })
      .catch(() => undefined);

    next();
  };
}
