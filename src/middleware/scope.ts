import { prisma } from "../config/prisma";

export async function guruForUser(userId: string) {
  return prisma.guru.findUnique({ where: { userId } });
}

export async function isGuruOwnerOfSiswa(guruId: string, siswaId: string) {
  const s = await prisma.siswa.findUnique({ where: { id: siswaId }, include: { kelas: true } });
  if (!s || !s.kelasId) return false;
  const [guru, pen] = await Promise.all([
    prisma.guru.findUnique({ where: { id: guruId }, select: { kelasWali: { where: { id: s.kelasId }, select: { id: true } } } }),
    prisma.penugasanGuru.findFirst({ where: { guruId, OR: [{ kelasId: s.kelasId }, { kelasId: null }] } }),
  ]);
  return Boolean(guru?.kelasWali.length || pen);
}

export async function hasPenugasan(guruId: string, kelasId: string, mapelId: string) {
  const [guru, pen] = await Promise.all([
    prisma.guru.findUnique({ where: { id: guruId, kelasWali: { some: { id: kelasId } } }, select: { id: true } }),
    prisma.penugasanGuru.findFirst({ where: { guruId, mataPelajaranId: mapelId, OR: [{ kelasId }, { kelasId: null }] } }),
  ]);
  return Boolean(guru || pen);
}

export type GuruScope = { guruId: string; kelasIds: string[] | "all" };

export async function guruClassScope(userId: string): Promise<GuruScope | null> {
  const g = await guruForUser(userId);
  if (!g) return null;
  const [pens, wali] = await Promise.all([
    prisma.penugasanGuru.findMany({ where: { guruId: g.id }, select: { kelasId: true } }),
    prisma.kelas.findMany({ where: { waliKelasId: g.id }, select: { id: true } }),
  ]);
  if (pens.some((p) => p.kelasId === null)) return { guruId: g.id, kelasIds: "all" };
  const kelasIds = [...new Set([...pens.flatMap((p) => (p.kelasId ? [p.kelasId] : [])), ...wali.map((k) => k.id)])];
  return { guruId: g.id, kelasIds };
}

export async function applyGuruSiswaScope(user: { id: string; role: string }, where: any, kelasId?: string) {
  if (user.role !== "GURU") {
    if (kelasId) where.kelasId = kelasId;
    return { ok: true as const };
  }
  const scope = await guruClassScope(user.id);
  if (!scope) return { ok: false as const, status: 403, message: "Profil guru tidak ditemukan" };
  if (scope.kelasIds === "all") {
    if (kelasId) where.kelasId = kelasId;
    return { ok: true as const };
  }
  if (kelasId) {
    if (!scope.kelasIds.includes(kelasId)) return { ok: false as const, status: 403, message: "Bukan tanggung jawab Anda" };
    where.kelasId = kelasId;
  } else {
    where.kelasId = { in: scope.kelasIds };
  }
  return { ok: true as const };
}

export async function guruCanAccessSiswa(user: { id: string; role: string }, siswaId: string): Promise<boolean> {
  if (user.role === "ADMIN" || user.role === "KEPSEK") return true;
  if (user.role !== "GURU") return false;
  const g = await guruForUser(user.id);
  if (!g) return false;
  return isGuruOwnerOfSiswa(g.id, siswaId);
}

export async function guruCanAccessKelas(user: { id: string; role: string }, kelasId: string): Promise<boolean> {
  if (user.role === "ADMIN" || user.role === "KEPSEK") return true;
  if (user.role !== "GURU") return false;
  const scope = await guruClassScope(user.id);
  if (!scope) return false;
  if (scope.kelasIds === "all") return true;
  return scope.kelasIds.includes(kelasId);
}
