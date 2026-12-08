import { createRouter, ok, fail } from "../lib/response";
import { prisma } from "../config/prisma";
import { authMiddleware } from "../middleware/auth";
import { requireParentOf, requireParentRole } from "../middleware/parent";
import { computeWeightedAverage, getActiveSemester, getAttendanceThreshold, getBobotMap } from "../services/academic.service";
import { generateRaporPdfBuffer } from "../services/raporPdf.service";
import { getSiswaTahfidzProgress } from "../services/tahfidz.service";

export const ortuRouter = createRouter();

ortuRouter.use(authMiddleware, requireParentRole);

ortuRouter.get("/anak", async (req: any, res) => {
  const [relasi, activeSem, threshold] = await Promise.all([
    prisma.waliSiswa.findMany({
      where: { userId: req.user.id, siswa: { deletedAt: null } },
      include: {
        siswa: {
          select: {
            id: true,
            nis: true,
            nama: true,
            jenisKelamin: true,
            kelas: {
              select: {
                id: true,
                nama: true,
                tingkat: true,
                tahunAjaran: true,
                waliKelas: { select: { nama: true } },
              },
            },
          },
        },
      },
      orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }],
    }),
    getActiveSemester().catch(() => null),
    getAttendanceThreshold(),
  ]);

  const siswaIds = relasi.map((r) => r.siswaId);
  if (!siswaIds.length) {
    return ok(res, []);
  }

  const [nilaiAgg, hadirAgg, totalAgg] = await Promise.all([
    prisma.nilai.groupBy({
      by: ["siswaId"],
      _avg: { nilai: true },
      where: {
        siswaId: { in: siswaIds },
        isPublished: true,
        ...(activeSem ? { semesterId: activeSem.id } : {}),
      },
    }),
    prisma.kehadiran.groupBy({
      by: ["siswaId"],
      _count: { id: true },
      where: {
        siswaId: { in: siswaIds },
        status: "HADIR",
        ...(activeSem ? { semesterId: activeSem.id } : {}),
      },
    }),
    prisma.kehadiran.groupBy({
      by: ["siswaId"],
      _count: { id: true },
      where: {
        siswaId: { in: siswaIds },
        ...(activeSem ? { semesterId: activeSem.id } : {}),
      },
    }),
  ]);

  const avgMap = new Map(nilaiAgg.map((n) => [n.siswaId, Number(n._avg.nilai || 0)]));
  const hadirMap = new Map(hadirAgg.map((h) => [h.siswaId, h._count.id]));
  const totalMap = new Map(totalAgg.map((t) => [t.siswaId, t._count.id]));

  const data = relasi.map((r) => {
    const avg = avgMap.get(r.siswaId) ?? 0;
    const total = totalMap.get(r.siswaId) ?? 0;
    const hadirCount = hadirMap.get(r.siswaId) ?? 0;
    const pct = total > 0 ? (hadirCount / total) * 100 : 100;
    let status: "BAIK" | "PERHATIAN" | "KRITIS" = "BAIK";
    if ((avg > 0 && avg < 70) || pct < threshold) status = "PERHATIAN";
    if ((avg > 0 && avg < 60) || pct < 60) status = "KRITIS";

    return {
      id: r.siswa.id,
      nis: r.siswa.nis,
      nama: r.siswa.nama,
      jenisKelamin: r.siswa.jenisKelamin,
      hubungan: r.hubungan,
      isPrimary: r.isPrimary,
      kelas: r.siswa.kelas
        ? { id: r.siswa.kelas.id, nama: r.siswa.kelas.nama, tingkat: r.siswa.kelas.tingkat, tahunAjaran: r.siswa.kelas.tahunAjaran }
        : null,
      waliKelas: r.siswa.kelas?.waliKelas?.nama || null,
      status,
    };
  });

  ok(res, data);
});

ortuRouter.get("/anak/:siswaId/ringkasan", requireParentOf(), async (req: any, res) => {
  const siswaId = String(req.params.siswaId);
  const semesterId = req.query.semesterId ? String(req.query.semesterId) : undefined;
  const activeSem = semesterId ? null : await getActiveSemester().catch(() => null);
  const targetSemId = semesterId || activeSem?.id;

  const [nilaiList, kehadiranList, prestasiCount, catatanTerbaru, bobotMap, riwayatRapor, tahfidzProgres] = await Promise.all([
    prisma.nilai.findMany({
      where: { siswaId, isPublished: true, ...(targetSemId ? { semesterId: targetSemId } : {}) },
      select: { mataPelajaranId: true, jenis: true, nilai: true },
    }),
    prisma.kehadiran.findMany({
      where: { siswaId, ...(targetSemId ? { semesterId: targetSemId } : {}) },
      select: { status: true },
    }),
    prisma.prestasi.count({
      where: { siswaId, statusVerifikasi: "DIVERIFIKASI" },
    }),
    prisma.catatanPerkembangan.findMany({
      where: { siswaId, visibleToParent: true },
      select: { id: true, aspek: true, isi: true, tanggal: true },
      orderBy: { tanggal: "desc" },
      take: 3,
    }),
    getBobotMap(),
    targetSemId
      ? prisma.riwayatKelasSiswa.findUnique({
          where: { siswaId_semesterId: { siswaId, semesterId: targetSemId } },
          select: { raporTerbitAt: true },
        })
      : Promise.resolve(null),
    getSiswaTahfidzProgress(siswaId, targetSemId, false).catch(() => null),
  ]);

  const byMapel: Record<string, { jenis: string; nilai: number }[]> = {};
  for (const n of nilaiList) {
    byMapel[n.mataPelajaranId] = byMapel[n.mataPelajaranId] || [];
    byMapel[n.mataPelajaranId].push({ jenis: n.jenis, nilai: Number(n.nilai) });
  }
  const perMapelAvg = Object.entries(byMapel).map(([mapelId, arr]) =>
    computeWeightedAverage(arr, bobotMap.byMapel.get(mapelId) ?? bobotMap.global)
  );
  const rataRataNilai = perMapelAvg.length
    ? Math.round((perMapelAvg.reduce((a, b) => a + b, 0) / perMapelAvg.length) * 100) / 100
    : 0;

  const totalHadir = kehadiranList.length;
  const hadirCount = kehadiranList.filter((k) => k.status === "HADIR").length;
  const persentaseKehadiran = totalHadir > 0 ? Math.round((hadirCount / totalHadir) * 10000) / 100 : 100;

  ok(res, {
    rataRataNilai,
    persentaseKehadiran,
    jumlahPrestasi: prestasiCount,
    tahfidz: tahfidzProgres
      ? {
          totalAyat: tahfidzProgres.totalAyat,
          juzTuntas: tahfidzProgres.juzTuntas,
          persentaseTotal: tahfidzProgres.persentaseTotal,
          terakhirSetor: tahfidzProgres.terakhirSetor,
          target: tahfidzProgres.target,
        }
      : null,
    raporTerbit: Boolean(riwayatRapor?.raporTerbitAt),
    catatanTerbaru,
  });
});

ortuRouter.get("/anak/:siswaId/nilai", requireParentOf(), async (req: any, res) => {
  const siswaId = String(req.params.siswaId);
  const semesterId = req.query.semesterId ? String(req.query.semesterId) : undefined;

  const [semuaNilai, bobotMap] = await Promise.all([
    prisma.nilai.findMany({
      where: { siswaId, isPublished: true },
      select: {
        id: true,
        mataPelajaranId: true,
        semesterId: true,
        periode: true,
        jenis: true,
        pertemuan: true,
        nilai: true,
        mapel: { select: { id: true, kode: true, nama: true, kkm: true } },
        semester: { select: { id: true, nama: true, tahunAjaran: { select: { nama: true } } } },
      },
      orderBy: { createdAt: "asc" },
    }),
    getBobotMap(),
  ]);

  const nilaiTerpilih = semesterId ? semuaNilai.filter((n) => n.semesterId === semesterId) : semuaNilai;

  const byMapel: Record<
    string,
    {
      mataPelajaranId: string;
      kode: string;
      nama: string;
      kkm: number;
      komponen: { id: string; jenis: string; pertemuan: number; nilai: number; periode: string }[];
    }
  > = {};

  for (const n of nilaiTerpilih) {
    if (!byMapel[n.mataPelajaranId]) {
      byMapel[n.mataPelajaranId] = {
        mataPelajaranId: n.mataPelajaranId,
        kode: n.mapel.kode,
        nama: n.mapel.nama,
        kkm: Number(n.mapel.kkm),
        komponen: [],
      };
    }
    byMapel[n.mataPelajaranId].komponen.push({
      id: n.id,
      jenis: n.jenis,
      pertemuan: n.pertemuan,
      nilai: Number(n.nilai),
      periode: n.periode,
    });
  }

  const perMapel = Object.values(byMapel).map((m) => {
    const bobot = bobotMap.byMapel.get(m.mataPelajaranId) ?? bobotMap.global;
    const nilaiAkhir = computeWeightedAverage(m.komponen, bobot);
    return {
      ...m,
      nilaiAkhir,
      tuntas: nilaiAkhir >= m.kkm,
    };
  });

  // Hitung tren antarsemester
  const bySem = new Map<string, { label: string; items: { mapelId: string; jenis: string; nilai: number }[] }>();
  for (const n of semuaNilai) {
    const key = n.semesterId || n.periode;
    const label = n.semester
      ? `${n.semester.tahunAjaran?.nama || ""} · ${n.semester.nama}`
      : n.periode;
    if (!bySem.has(key)) bySem.set(key, { label, items: [] });
    bySem.get(key)!.items.push({ mapelId: n.mataPelajaranId, jenis: n.jenis, nilai: Number(n.nilai) });
  }

  const trenSemester = Array.from(bySem.entries()).map(([id, entry]) => {
    const grouped: Record<string, { jenis: string; nilai: number }[]> = {};
    for (const it of entry.items) {
      grouped[it.mapelId] = grouped[it.mapelId] || [];
      grouped[it.mapelId].push({ jenis: it.jenis, nilai: it.nilai });
    }
    const mapelAvgs = Object.entries(grouped).map(([mId, arr]) =>
      computeWeightedAverage(arr, bobotMap.byMapel.get(mId) ?? bobotMap.global)
    );
    const rataRata = mapelAvgs.length
      ? Math.round((mapelAvgs.reduce((a, b) => a + b, 0) / mapelAvgs.length) * 100) / 100
      : 0;
    return { semesterId: id, label: entry.label, rataRata };
  });

  ok(res, { perMapel, trenSemester });
});

ortuRouter.get("/anak/:siswaId/kehadiran", requireParentOf(), async (req: any, res) => {
  const siswaId = String(req.params.siswaId);
  const semesterId = req.query.semesterId ? String(req.query.semesterId) : undefined;

  const list = await prisma.kehadiran.findMany({
    where: { siswaId, ...(semesterId ? { semesterId } : {}) },
    select: {
      id: true,
      tanggal: true,
      status: true,
      keterangan: true,
      mapel: { select: { id: true, nama: true } },
    },
    orderBy: { tanggal: "desc" },
  });

  const rekap = {
    HADIR: list.filter((k) => k.status === "HADIR").length,
    SAKIT: list.filter((k) => k.status === "SAKIT").length,
    IZIN: list.filter((k) => k.status === "IZIN").length,
    ALPA: list.filter((k) => k.status === "ALPA").length,
    total: list.length,
    persentase: list.length
      ? Math.round((list.filter((k) => k.status === "HADIR").length / list.length) * 10000) / 100
      : 100,
  };

  ok(res, { rekap, riwayat: list });
});

ortuRouter.get("/anak/:siswaId/prestasi", requireParentOf(), async (req: any, res) => {
  const siswaId = String(req.params.siswaId);
  const list = await prisma.prestasi.findMany({
    where: { siswaId, statusVerifikasi: "DIVERIFIKASI" },
    select: {
      id: true,
      judul: true,
      bidang: true,
      tingkat: true,
      peringkat: true,
      tanggalPerolehan: true,
      penyelenggara: true,
    },
    orderBy: { tanggalPerolehan: "desc" },
  });
  ok(res, list);
});

ortuRouter.get("/anak/:siswaId/catatan", requireParentOf(), async (req: any, res) => {
  const siswaId = String(req.params.siswaId);
  const list = await prisma.catatanPerkembangan.findMany({
    where: { siswaId, visibleToParent: true },
    select: {
      id: true,
      aspek: true,
      isi: true,
      tanggal: true,
      semesterId: true,
    },
    orderBy: { tanggal: "desc" },
  });
  ok(res, list);
});

ortuRouter.get("/anak/:siswaId/rapor/:semesterId/pdf", requireParentOf(), async (req: any, res) => {
  const siswaId = String(req.params.siswaId);
  const semesterId = String(req.params.semesterId);

  const riwayat = await prisma.riwayatKelasSiswa.findUnique({
    where: { siswaId_semesterId: { siswaId, semesterId } },
    select: { raporTerbitAt: true },
  });

  if (!riwayat || !riwayat.raporTerbitAt) {
    return fail(res, 403, "FORBIDDEN", "Rapor semester ini belum diterbitkan");
  }

  const result = await generateRaporPdfBuffer({
    siswaId,
    semesterId,
    onlyPublishedNilai: true,
  });

  if (!result) {
    return fail(res, 404, "NOT_FOUND", "Data siswa tidak ditemukan");
  }

  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="${result.filename}"`);
  res.send(result.buffer);
});

ortuRouter.get("/anak/:siswaId/tahfidz", requireParentOf(), async (req: any, res) => {
  const siswaId = String(req.params.siswaId);
  const semesterId = req.query.semesterId ? String(req.query.semesterId) : undefined;
  const progres = await getSiswaTahfidzProgress(siswaId, semesterId, false);
  if (!progres) return fail(res, 404, "NOT_FOUND", "Data siswa tidak ditemukan");
  ok(res, progres);
});
