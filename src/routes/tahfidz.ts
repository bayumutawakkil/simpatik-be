import { z } from "zod";
import { createRouter, ok, fail, sendError } from "../lib/response";
import { prisma } from "../config/prisma";
import { env } from "../config/env";
import { authMiddleware } from "../middleware/auth";
import { requireRole } from "../middleware/roles";
import {
  guruCanAccessKelas,
  guruCanAccessTahfidzSiswa,
  guruForUser,
  guruTahfidzSiswaIds,
  resolveGuruIdForAdmin,
} from "../middleware/scope";
import { getActiveSemester } from "../services/academic.service";
import { NotificationService } from "../services/notification.service";
import {
  getSiswaTahfidzProgress,
  getTahfidzWeights,
  loadQuranReference,
  rebuildProgres,
  recordSetoran,
} from "../services/tahfidz.service";

export const tahfidzRouter = createRouter();

const setoranItemSchema = z.object({
  siswaId: z.string().uuid("siswaId tidak valid"),
  semesterId: z.string().uuid().optional(),
  halaqahId: z.string().uuid().nullable().optional(),
  guruId: z.string().uuid().optional(),
  tanggal: z.string().refine((v) => !Number.isNaN(Date.parse(v)), "Tanggal tidak valid"),
  jenis: z.enum(["ZIYADAH", "MURAJAAH"]),
  surahMulaiId: z.number().int().min(1).max(114),
  ayatMulai: z.number().int().min(1),
  surahSelesaiId: z.number().int().min(1).max(114),
  ayatSelesai: z.number().int().min(1),
  nilaiTajwid: z.number().min(0).max(100),
  nilaiMakhraj: z.number().min(0).max(100),
  nilaiKelancaran: z.number().min(0).max(100),
  status: z.enum(["LANCAR", "PERLU_PERBAIKAN", "ULANG"]),
  catatan: z.string().optional().nullable(),
});

const batchSetoranSchema = z.object({
  items: z.array(setoranItemSchema).min(1, "Minimal 1 setoran"),
});

const updateSetoranSchema = z.object({
  tanggal: z.string().refine((v) => !Number.isNaN(Date.parse(v)), "Tanggal tidak valid").optional(),
  jenis: z.enum(["ZIYADAH", "MURAJAAH"]).optional(),
  surahMulaiId: z.number().int().min(1).max(114).optional(),
  ayatMulai: z.number().int().min(1).optional(),
  surahSelesaiId: z.number().int().min(1).max(114).optional(),
  ayatSelesai: z.number().int().min(1).optional(),
  nilaiTajwid: z.number().min(0).max(100).optional(),
  nilaiMakhraj: z.number().min(0).max(100).optional(),
  nilaiKelancaran: z.number().min(0).max(100).optional(),
  status: z.enum(["LANCAR", "PERLU_PERBAIKAN", "ULANG"]).optional(),
  catatan: z.string().optional().nullable(),
});

const halaqahSchema = z.object({
  nama: z.string().trim().min(1, "Nama halaqah wajib diisi").max(80),
  muhafizId: z.string().uuid("muhafizId tidak valid"),
  semesterId: z.string().uuid().optional(),
});

const anggotaSchema = z.object({
  siswaIds: z.array(z.string().uuid("siswaId tidak valid")),
});

const targetSchema = z
  .object({
    semesterId: z.string().uuid().optional(),
    kelasId: z.string().uuid().nullable().optional(),
    siswaId: z.string().uuid().nullable().optional(),
    targetAyat: z.number().int().positive("targetAyat harus > 0"),
    keterangan: z.string().optional().nullable(),
  })
  .refine((d) => Boolean(d.kelasId) !== Boolean(d.siswaId), {
    message: "Tepat satu dari kelasId atau siswaId harus diisi",
  });

// Data Referensi Qur'an
tahfidzRouter.get("/surah", authMiddleware, async (_req, res) => {
  const ref = await loadQuranReference();
  ok(res, ref.surahList);
});

tahfidzRouter.get("/juz", authMiddleware, async (_req, res) => {
  const ref = await loadQuranReference();
  ok(res, ref.juzBatas);
});

// Setoran Tahfidz
tahfidzRouter.get("/setoran", authMiddleware, async (req: any, res) => {
  const siswaId = req.query.siswaId ? String(req.query.siswaId) : undefined;
  const halaqahId = req.query.halaqahId ? String(req.query.halaqahId) : undefined;
  const semesterId = req.query.semesterId ? String(req.query.semesterId) : undefined;
  const jenis = req.query.jenis ? String(req.query.jenis) : undefined;
  const status = req.query.status ? String(req.query.status) : undefined;

  const where: any = {};

  if (req.user.role === "GURU") {
    if (siswaId) {
      const allowed = await guruCanAccessTahfidzSiswa(req.user, siswaId);
      if (!allowed) return fail(res, 403, "FORBIDDEN", "Anda tidak memiliki akses ke data tahfidz siswa ini");
      where.siswaId = siswaId;
    } else {
      const allowedIds = await guruTahfidzSiswaIds(req.user.id);
      if (!allowedIds) return fail(res, 403, "FORBIDDEN", "Profil guru tidak ditemukan");
      if (allowedIds !== "all") {
        where.siswaId = { in: allowedIds };
      }
    }
  } else if (siswaId) {
    where.siswaId = siswaId;
  }

  if (halaqahId) where.halaqahId = halaqahId;
  if (semesterId) where.semesterId = semesterId;
  if (jenis) where.jenis = jenis;
  if (status) where.status = status;

  const list = await prisma.setoranTahfidz.findMany({
    where,
    include: {
      siswa: { select: { id: true, nis: true, nama: true, kelas: { select: { id: true, nama: true } } } },
      guru: { select: { id: true, nama: true } },
      surahMulai: { select: { id: true, nama: true } },
      surahSelesai: { select: { id: true, nama: true } },
      halaqah: { select: { id: true, nama: true } },
    },
    orderBy: [{ tanggal: "desc" }, { createdAt: "desc" }],
    take: 200,
  });
  ok(res, list);
});

tahfidzRouter.post("/setoran", authMiddleware, requireRole("GURU", "ADMIN"), async (req: any, res) => {
  const body = req.body || {};
  const parsed = setoranItemSchema.safeParse({
    ...body,
    surahMulaiId: Number(body.surahMulaiId),
    ayatMulai: Number(body.ayatMulai),
    surahSelesaiId: Number(body.surahSelesaiId),
    ayatSelesai: Number(body.ayatSelesai),
    nilaiTajwid: Number(body.nilaiTajwid),
    nilaiMakhraj: Number(body.nilaiMakhraj),
    nilaiKelancaran: Number(body.nilaiKelancaran),
  });
  if (!parsed.success) {
    return fail(res, 400, "VALIDATION_ERROR", parsed.error.issues[0]?.message || "Data setoran tidak valid");
  }

  const data = parsed.data;
  const siswa = await prisma.siswa.findUnique({ where: { id: data.siswaId } });
  if (!siswa || siswa.deletedAt) return fail(res, 404, "NOT_FOUND", "Siswa tidak ditemukan");

  let guruId: string;
  if (req.user.role === "GURU") {
    const g = await guruForUser(req.user.id);
    const allowed = await guruCanAccessTahfidzSiswa(req.user, data.siswaId);
    if (!g || !allowed) {
      return fail(res, 403, "FORBIDDEN", "Anda tidak memiliki akses mencatat setoran siswa ini");
    }
    guruId = g.id;
  } else {
    const resolved = await resolveGuruIdForAdmin(data.guruId, data.siswaId);
    if (!resolved) return fail(res, 400, "VALIDATION_ERROR", "guruId guru yang valid wajib disertakan");
    guruId = resolved;
  }

  const activeSem = !data.semesterId ? await getActiveSemester().catch(() => null) : null;
  const semesterId = data.semesterId || activeSem?.id;
  if (!semesterId) return fail(res, 400, "VALIDATION_ERROR", "Semester aktif belum tersedia");

  try {
    const [ref, weights] = await Promise.all([loadQuranReference(), getTahfidzWeights()]);
    const created = await prisma.$transaction((tx) =>
      recordSetoran(
        tx,
        {
          siswaId: data.siswaId,
          guruId,
          semesterId,
          halaqahId: data.halaqahId ?? null,
          tanggal: new Date(data.tanggal),
          jenis: data.jenis,
          surahMulaiId: data.surahMulaiId,
          ayatMulai: data.ayatMulai,
          surahSelesaiId: data.surahSelesaiId,
          ayatSelesai: data.ayatSelesai,
          nilaiTajwid: data.nilaiTajwid,
          nilaiMakhraj: data.nilaiMakhraj,
          nilaiKelancaran: data.nilaiKelancaran,
          status: data.status,
          catatan: data.catatan ?? null,
        },
        ref.surahList,
        weights
      )
    );
    ok(res, created, "Setoran tahfidz berhasil dicatat");
    void NotificationService.notifyParentsOfSiswa(data.siswaId, "TAHFIDZ_SETORAN", {
      judul: "Setoran Tahfidz Baru",
      isi: `Setoran ${data.jenis} (${created.jumlahAyat} ayat, nilai ${created.nilaiAkhir}) telah dicatat untuk ${siswa.nama}.`,
    }).catch(() => {});
  } catch (err) {
    sendError(res, err);
  }
});

tahfidzRouter.post("/setoran/batch", authMiddleware, requireRole("GURU", "ADMIN"), async (req: any, res) => {
  const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
  const normalized = rawItems.map((it: any) => ({
    ...it,
    surahMulaiId: Number(it?.surahMulaiId),
    ayatMulai: Number(it?.ayatMulai),
    surahSelesaiId: Number(it?.surahSelesaiId),
    ayatSelesai: Number(it?.ayatSelesai),
    nilaiTajwid: Number(it?.nilaiTajwid),
    nilaiMakhraj: Number(it?.nilaiMakhraj),
    nilaiKelancaran: Number(it?.nilaiKelancaran),
  }));
  const parsed = batchSetoranSchema.safeParse({ items: normalized });
  if (!parsed.success) {
    return fail(res, 400, "VALIDATION_ERROR", parsed.error.issues[0]?.message || "Data batch setoran tidak valid");
  }

  const g = req.user.role === "GURU" ? await guruForUser(req.user.id) : null;
  if (req.user.role === "GURU" && !g) return fail(res, 403, "FORBIDDEN", "Profil guru tidak ditemukan");

  const activeSem = await getActiveSemester().catch(() => null);
  const [ref, weights] = await Promise.all([loadQuranReference(), getTahfidzWeights()]);

  for (const it of parsed.data.items) {
    if (req.user.role === "GURU" && !(await guruCanAccessTahfidzSiswa(req.user, it.siswaId))) {
      return fail(res, 403, "FORBIDDEN", "Ada siswa di luar cakupan halaqah/kelas Anda");
    }
  }

  try {
    const results = await prisma.$transaction(async (tx) => {
      const createdList = [];
      for (const it of parsed.data.items) {
        const guruId = g ? g.id : await resolveGuruIdForAdmin(it.guruId, it.siswaId);
        const semesterId = it.semesterId || activeSem?.id;
        if (!guruId || !semesterId) {
          throw new Error("Guru atau semester aktif tidak valid untuk salah satu item");
        }
        const rec = await recordSetoran(
          tx,
          {
            siswaId: it.siswaId,
            guruId,
            semesterId,
            halaqahId: it.halaqahId ?? null,
            tanggal: new Date(it.tanggal),
            jenis: it.jenis,
            surahMulaiId: it.surahMulaiId,
            ayatMulai: it.ayatMulai,
            surahSelesaiId: it.surahSelesaiId,
            ayatSelesai: it.ayatSelesai,
            nilaiTajwid: it.nilaiTajwid,
            nilaiMakhraj: it.nilaiMakhraj,
            nilaiKelancaran: it.nilaiKelancaran,
            status: it.status,
            catatan: it.catatan ?? null,
          },
          ref.surahList,
          weights
        );
        createdList.push(rec);
      }
      return createdList;
    });
    ok(res, results, "Batch setoran tahfidz berhasil disimpan");
    for (const rec of results) {
      void NotificationService.notifyParentsOfSiswa(rec.siswaId, "TAHFIDZ_SETORAN", {
        judul: "Setoran Tahfidz Baru",
        isi: `Setoran ${rec.jenis} (${rec.jumlahAyat} ayat, nilai ${rec.nilaiAkhir}) telah dicatat.`,
      }).catch(() => {});
    }
  } catch (err) {
    sendError(res, err);
  }
});

tahfidzRouter.put("/setoran/:id", authMiddleware, requireRole("GURU", "ADMIN"), async (req: any, res) => {
  const id = String(req.params.id);
  const existing = await prisma.setoranTahfidz.findUnique({ where: { id } });
  if (!existing) return fail(res, 404, "NOT_FOUND", "Setoran tidak ditemukan");

  if (req.user.role === "GURU") {
    const allowed = await guruCanAccessTahfidzSiswa(req.user, existing.siswaId);
    if (!allowed) return fail(res, 403, "FORBIDDEN", "Anda tidak berhak mengubah setoran siswa ini");
  }

  const body = req.body || {};
  const parsed = updateSetoranSchema.safeParse({
    ...body,
    ...(body.surahMulaiId !== undefined ? { surahMulaiId: Number(body.surahMulaiId) } : {}),
    ...(body.ayatMulai !== undefined ? { ayatMulai: Number(body.ayatMulai) } : {}),
    ...(body.surahSelesaiId !== undefined ? { surahSelesaiId: Number(body.surahSelesaiId) } : {}),
    ...(body.ayatSelesai !== undefined ? { ayatSelesai: Number(body.ayatSelesai) } : {}),
    ...(body.nilaiTajwid !== undefined ? { nilaiTajwid: Number(body.nilaiTajwid) } : {}),
    ...(body.nilaiMakhraj !== undefined ? { nilaiMakhraj: Number(body.nilaiMakhraj) } : {}),
    ...(body.nilaiKelancaran !== undefined ? { nilaiKelancaran: Number(body.nilaiKelancaran) } : {}),
  });
  if (!parsed.success) {
    return fail(res, 400, "VALIDATION_ERROR", parsed.error.issues[0]?.message || "Data perubahan tidak valid");
  }

  try {
    const [ref, weights] = await Promise.all([loadQuranReference(), getTahfidzWeights()]);
    const { expandAyatRange, computeTahfidzNilaiAkhir } = await import("../services/tahfidz.service");

    const nextSurahMulai = parsed.data.surahMulaiId ?? existing.surahMulaiId;
    const nextAyatMulai = parsed.data.ayatMulai ?? existing.ayatMulai;
    const nextSurahSelesai = parsed.data.surahSelesaiId ?? existing.surahSelesaiId;
    const nextAyatSelesai = parsed.data.ayatSelesai ?? existing.ayatSelesai;
    const nextTajwid = parsed.data.nilaiTajwid ?? Number(existing.nilaiTajwid);
    const nextMakhraj = parsed.data.nilaiMakhraj ?? Number(existing.nilaiMakhraj);
    const nextKelancaran = parsed.data.nilaiKelancaran ?? Number(existing.nilaiKelancaran);

    const ayatItems = expandAyatRange(ref.surahList, nextSurahMulai, nextAyatMulai, nextSurahSelesai, nextAyatSelesai);
    const nilaiAkhir = computeTahfidzNilaiAkhir(nextTajwid, nextMakhraj, nextKelancaran, weights);

    const updated = await prisma.$transaction(async (tx) => {
      const rec = await tx.setoranTahfidz.update({
        where: { id },
        data: {
          ...(parsed.data.tanggal ? { tanggal: new Date(parsed.data.tanggal) } : {}),
          ...(parsed.data.jenis ? { jenis: parsed.data.jenis } : {}),
          surahMulaiId: nextSurahMulai,
          ayatMulai: nextAyatMulai,
          surahSelesaiId: nextSurahSelesai,
          ayatSelesai: nextAyatSelesai,
          jumlahAyat: ayatItems.length,
          nilaiTajwid: nextTajwid,
          nilaiMakhraj: nextMakhraj,
          nilaiKelancaran: nextKelancaran,
          nilaiAkhir,
          ...(parsed.data.status ? { status: parsed.data.status } : {}),
          ...(parsed.data.catatan !== undefined ? { catatan: parsed.data.catatan } : {}),
        },
      });
      await rebuildProgres(tx, existing.siswaId, ref.surahList);
      return rec;
    });

    ok(res, updated, "Setoran diperbarui dan progres dibangun ulang");
  } catch (err) {
    sendError(res, err);
  }
});

tahfidzRouter.delete("/setoran/:id", authMiddleware, requireRole("GURU", "ADMIN"), async (req: any, res) => {
  const id = String(req.params.id);
  const existing = await prisma.setoranTahfidz.findUnique({ where: { id } });
  if (!existing) return fail(res, 404, "NOT_FOUND", "Setoran tidak ditemukan");

  if (req.user.role === "GURU") {
    const allowed = await guruCanAccessTahfidzSiswa(req.user, existing.siswaId);
    if (!allowed) return fail(res, 403, "FORBIDDEN", "Anda tidak berhak menghapus setoran siswa ini");
  }

  try {
    const ref = await loadQuranReference();
    await prisma.$transaction(async (tx) => {
      await tx.setoranTahfidz.delete({ where: { id } });
      await rebuildProgres(tx, existing.siswaId, ref.surahList);
    });
    ok(res, null, "Setoran dihapus dan progres dibangun ulang");
  } catch (err) {
    sendError(res, err);
  }
});

// Progres Agregat Kelas & Halaqah (didaftarkan sebelum /progres/:siswaId)
tahfidzRouter.get("/progres/kelas/:kelasId", authMiddleware, async (req: any, res) => {
  const kelasId = String(req.params.kelasId);
  if (req.user.role === "GURU" && !(await guruCanAccessKelas(req.user, kelasId))) {
    return fail(res, 403, "FORBIDDEN", "Anda tidak memiliki akses ke kelas ini");
  }

  const siswaList = await prisma.siswa.findMany({
    where: { kelasId, deletedAt: null },
    select: { id: true, nis: true, nama: true },
    orderBy: { nama: "asc" },
  });
  const siswaIds = siswaList.map((s) => s.id);
  if (!siswaIds.length) return ok(res, []);

  const [progresAgg, lastSetoranAgg] = await Promise.all([
    prisma.progresAyatHafalan.groupBy({
      by: ["siswaId"],
      _count: { ayat: true },
      where: { siswaId: { in: siswaIds } },
    }),
    prisma.setoranTahfidz.groupBy({
      by: ["siswaId"],
      _max: { tanggal: true },
      _avg: { nilaiAkhir: true },
      where: { siswaId: { in: siswaIds } },
    }),
  ]);

  const countMap = new Map(progresAgg.map((p) => [p.siswaId, p._count.ayat]));
  const lastMap = new Map(lastSetoranAgg.map((l) => [l.siswaId, { tanggal: l._max.tanggal, avg: Number(l._avg.nilaiAkhir || 0) }]));

  ok(
    res,
    siswaList.map((s) => ({
      siswaId: s.id,
      nis: s.nis,
      nama: s.nama,
      totalAyat: countMap.get(s.id) || 0,
      terakhirSetor: lastMap.get(s.id)?.tanggal || null,
      rataRataNilai: Math.round((lastMap.get(s.id)?.avg || 0) * 100) / 100,
    }))
  );
});

tahfidzRouter.get("/progres/halaqah/:halaqahId", authMiddleware, async (req: any, res) => {
  const halaqahId = String(req.params.halaqahId);
  const halaqah = await prisma.halaqah.findUnique({
    where: { id: halaqahId },
    include: {
      muhafiz: { select: { id: true, nama: true } },
      anggota: { include: { siswa: { select: { id: true, nis: true, nama: true, deletedAt: true } } } },
    },
  });
  if (!halaqah || halaqah.deletedAt) return fail(res, 404, "NOT_FOUND", "Halaqah tidak ditemukan");

  if (req.user.role === "GURU") {
    const g = await guruForUser(req.user.id);
    if (!g || halaqah.muhafizId !== g.id) {
      return fail(res, 403, "FORBIDDEN", "Anda bukan muhafiz halaqah ini");
    }
  }

  const activeSiswa = halaqah.anggota.map((a) => a.siswa).filter((s) => !s.deletedAt);
  const siswaIds = activeSiswa.map((s) => s.id);
  if (!siswaIds.length) {
    return ok(res, { halaqah: { id: halaqah.id, nama: halaqah.nama, muhafiz: halaqah.muhafiz }, siswa: [] });
  }

  const [progresAgg, lastSetoranAgg] = await Promise.all([
    prisma.progresAyatHafalan.groupBy({
      by: ["siswaId"],
      _count: { ayat: true },
      where: { siswaId: { in: siswaIds } },
    }),
    prisma.setoranTahfidz.groupBy({
      by: ["siswaId"],
      _max: { tanggal: true },
      _avg: { nilaiAkhir: true },
      where: { siswaId: { in: siswaIds } },
    }),
  ]);

  const countMap = new Map(progresAgg.map((p) => [p.siswaId, p._count.ayat]));
  const lastMap = new Map(lastSetoranAgg.map((l) => [l.siswaId, { tanggal: l._max.tanggal, avg: Number(l._avg.nilaiAkhir || 0) }]));

  ok(res, {
    halaqah: { id: halaqah.id, nama: halaqah.nama, muhafiz: halaqah.muhafiz },
    siswa: activeSiswa.map((s) => ({
      siswaId: s.id,
      nis: s.nis,
      nama: s.nama,
      totalAyat: countMap.get(s.id) || 0,
      terakhirSetor: lastMap.get(s.id)?.tanggal || null,
      rataRataNilai: Math.round((lastMap.get(s.id)?.avg || 0) * 100) / 100,
    })),
  });
});

// Pure READ: Progres Siswa
tahfidzRouter.get("/progres/:siswaId", authMiddleware, async (req: any, res) => {
  const siswaId = String(req.params.siswaId);
  const semesterId = req.query.semesterId ? String(req.query.semesterId) : undefined;

  if (req.user.role === "GURU") {
    const allowed = await guruCanAccessTahfidzSiswa(req.user, siswaId);
    if (!allowed) return fail(res, 403, "FORBIDDEN", "Anda tidak memiliki akses ke progres tahfidz siswa ini");
  }

  const progress = await getSiswaTahfidzProgress(siswaId, semesterId, true);
  if (!progress) return fail(res, 404, "NOT_FOUND", "Siswa tidak ditemukan");
  ok(res, progress);
});

// Halaqah CRUD
tahfidzRouter.get("/halaqah", authMiddleware, async (req: any, res) => {
  const where: any = { deletedAt: null };
  if (req.query.semesterId) where.semesterId = String(req.query.semesterId);
  if (req.user.role === "GURU") {
    const g = await guruForUser(req.user.id);
    if (!g) return fail(res, 403, "FORBIDDEN", "Profil guru tidak ditemukan");
    where.muhafizId = g.id;
  }

  const list = await prisma.halaqah.findMany({
    where,
    include: {
      muhafiz: { select: { id: true, nama: true } },
      semester: { include: { tahunAjaran: true } },
      anggota: { include: { siswa: { select: { id: true, nis: true, nama: true } } } },
    },
    orderBy: { nama: "asc" },
  });
  ok(res, list);
});

tahfidzRouter.post("/halaqah", authMiddleware, requireRole("ADMIN"), async (req, res) => {
  const parsed = halaqahSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return fail(res, 400, "VALIDATION_ERROR", parsed.error.issues[0]?.message || "Data halaqah tidak valid");
  }
  const activeSem = !parsed.data.semesterId ? await getActiveSemester().catch(() => null) : null;
  const semesterId = parsed.data.semesterId || activeSem?.id;
  if (!semesterId) return fail(res, 400, "VALIDATION_ERROR", "Semester aktif belum tersedia");

  try {
    const created = await prisma.halaqah.create({
      data: { nama: parsed.data.nama, muhafizId: parsed.data.muhafizId, semesterId },
      include: { muhafiz: { select: { id: true, nama: true } } },
    });
    ok(res, created, "Halaqah berhasil dibuat");
  } catch (err) {
    sendError(res, err);
  }
});

tahfidzRouter.put("/halaqah/:id", authMiddleware, requireRole("ADMIN"), async (req, res) => {
  const parsed = halaqahSchema.partial().safeParse(req.body || {});
  if (!parsed.success) {
    return fail(res, 400, "VALIDATION_ERROR", parsed.error.issues[0]?.message || "Data halaqah tidak valid");
  }
  try {
    const updated = await prisma.halaqah.update({
      where: { id: String(req.params.id) },
      data: parsed.data,
    });
    ok(res, updated);
  } catch (err) {
    sendError(res, err);
  }
});

tahfidzRouter.delete("/halaqah/:id", authMiddleware, requireRole("ADMIN"), async (req, res) => {
  try {
    await prisma.halaqah.update({ where: { id: String(req.params.id) }, data: { deletedAt: new Date() } });
    ok(res, null, "Halaqah dihapus");
  } catch (err) {
    sendError(res, err);
  }
});

tahfidzRouter.put("/halaqah/:id/anggota", authMiddleware, requireRole("ADMIN", "GURU"), async (req: any, res) => {
  const halaqahId = String(req.params.id);
  const halaqah = await prisma.halaqah.findUnique({ where: { id: halaqahId } });
  if (!halaqah || halaqah.deletedAt) return fail(res, 404, "NOT_FOUND", "Halaqah tidak ditemukan");

  if (req.user.role === "GURU") {
    const [g, setting] = await Promise.all([
      guruForUser(req.user.id),
      prisma.pengaturanSistem.findUnique({ where: { kunci: "TAHFIDZ_MUHAFIZ_KELOLA_ANGGOTA" } }).catch(() => null),
    ]);
    const allowedByAdmin = setting?.nilai === "true";
    if (!allowedByAdmin || !g || halaqah.muhafizId !== g.id) {
      return fail(res, 403, "FORBIDDEN", "Pengelolaan anggota halaqah hanya diizinkan oleh Admin");
    }
  }

  const parsed = anggotaSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return fail(res, 400, "VALIDATION_ERROR", parsed.error.issues[0]?.message || "siswaIds tidak valid");
  }

  try {
    await prisma.$transaction(async (tx) => {
      await tx.halaqahAnggota.deleteMany({ where: { halaqahId } });
      if (parsed.data.siswaIds.length > 0) {
        await tx.halaqahAnggota.createMany({
          data: [...new Set(parsed.data.siswaIds)].map((siswaId) => ({ halaqahId, siswaId })),
          skipDuplicates: true,
        });
      }
    });
    ok(res, { halaqahId, totalAnggota: parsed.data.siswaIds.length }, "Anggota halaqah diperbarui");
  } catch (err) {
    sendError(res, err);
  }
});

// Target Tahfidz
tahfidzRouter.get("/target", authMiddleware, async (req, res) => {
  const where: any = {};
  if (req.query.semesterId) where.semesterId = String(req.query.semesterId);
  const list = await prisma.targetTahfidz.findMany({
    where,
    include: {
      semester: { include: { tahunAjaran: true } },
      kelas: { select: { id: true, nama: true } },
      siswa: { select: { id: true, nis: true, nama: true } },
    },
    orderBy: { createdAt: "desc" },
  });
  ok(res, list);
});

tahfidzRouter.post("/target", authMiddleware, requireRole("ADMIN"), async (req, res) => {
  const body = req.body || {};
  const parsed = targetSchema.safeParse({
    ...body,
    kelasId: body.kelasId || null,
    siswaId: body.siswaId || null,
    targetAyat: Number(body.targetAyat),
  });
  if (!parsed.success) {
    return fail(res, 400, "VALIDATION_ERROR", parsed.error.issues[0]?.message || "Target tahfidz tidak valid");
  }
  const activeSem = !parsed.data.semesterId ? await getActiveSemester().catch(() => null) : null;
  const semesterId = parsed.data.semesterId || activeSem?.id;
  if (!semesterId) return fail(res, 400, "VALIDATION_ERROR", "Semester aktif belum tersedia");

  try {
    const created = await prisma.targetTahfidz.create({
      data: {
        semesterId,
        kelasId: parsed.data.kelasId ?? null,
        siswaId: parsed.data.siswaId ?? null,
        targetAyat: parsed.data.targetAyat,
        keterangan: parsed.data.keterangan ?? null,
      },
    });
    ok(res, created, "Target tahfidz dibuat");
  } catch (err) {
    sendError(res, err);
  }
});

tahfidzRouter.put("/target/:id", authMiddleware, requireRole("ADMIN"), async (req, res) => {
  const targetAyat = Number(req.body?.targetAyat);
  if (Number.isNaN(targetAyat) || targetAyat <= 0) {
    return fail(res, 400, "VALIDATION_ERROR", "targetAyat harus > 0");
  }
  try {
    const updated = await prisma.targetTahfidz.update({
      where: { id: String(req.params.id) },
      data: {
        targetAyat,
        ...(req.body?.keterangan !== undefined ? { keterangan: req.body.keterangan } : {}),
      },
    });
    ok(res, updated);
  } catch (err) {
    sendError(res, err);
  }
});

tahfidzRouter.delete("/target/:id", authMiddleware, requireRole("ADMIN"), async (req, res) => {
  try {
    await prisma.targetTahfidz.delete({ where: { id: String(req.params.id) } });
    ok(res, null, "Target tahfidz dihapus");
  } catch (err) {
    sendError(res, err);
  }
});

// Peringatan Tahfidz (belum setor > N hari)
tahfidzRouter.get("/peringatan", authMiddleware, async (req: any, res) => {
  const maxDays = Number(req.query.hari || env.TAHFIDZ_HARI_TANPA_SETORAN);
  const whereSiswa: any = { deletedAt: null };

  if (req.user.role === "GURU") {
    const allowedIds = await guruTahfidzSiswaIds(req.user.id);
    if (!allowedIds) return fail(res, 403, "FORBIDDEN", "Profil guru tidak ditemukan");
    if (allowedIds !== "all") {
      whereSiswa.id = { in: allowedIds };
    }
  }

  const siswaList = await prisma.siswa.findMany({
    where: whereSiswa,
    select: { id: true, nis: true, nama: true, kelas: { select: { id: true, nama: true } } },
  });
  const siswaIds = siswaList.map((s) => s.id);
  if (!siswaIds.length) return ok(res, []);

  const lastSetoran = await prisma.setoranTahfidz.groupBy({
    by: ["siswaId"],
    _max: { tanggal: true },
    where: { siswaId: { in: siswaIds } },
  });
  const lastMap = new Map(lastSetoran.map((l) => [l.siswaId, l._max.tanggal]));
  const cutoff = Date.now() - maxDays * 86400000;

  const warnings = [];
  for (const s of siswaList) {
    const lastDate = lastMap.get(s.id);
    if (!lastDate || new Date(lastDate).getTime() < cutoff) {
      const hariTanpaSetoran = lastDate
        ? Math.floor((Date.now() - new Date(lastDate).getTime()) / 86400000)
        : null;
      warnings.push({
        siswa: s,
        terakhirSetor: lastDate || null,
        hariTanpaSetoran,
        alasan: lastDate ? `Belum setor ${hariTanpaSetoran} hari` : "Belum pernah setor",
      });
    }
  }

  ok(res, warnings);
});
