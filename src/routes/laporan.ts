import { createRouter, ok, fail } from "../lib/response";
import { prisma } from "../config/prisma";
import { authMiddleware } from "../middleware/auth";
import { requireRole } from "../middleware/roles";
import { guruClassScope, guruCanAccessSiswa } from "../middleware/scope";
import { computeWeightedAverage, getBobotMap } from "../services/academic.service";
import { generateRaporPdfBuffer } from "../services/raporPdf.service";

export const laporanRouter = createRouter();

laporanRouter.get("/siswa", authMiddleware, requireRole("ADMIN", "KEPSEK"), async (req, res) => {
  const format = String(req.query.format || "json");
  const data = await prisma.siswa.findMany({ where: { deletedAt: null }, include: { kelas: true } });
  if (format === "csv") {
    const csv = ["Nama,NIS,Kelas", ...data.map((s) => `${s.nama},${s.nis},${s.kelas?.nama || ""}`)].join("\n");
    res.setHeader("Content-Disposition", `attachment; filename="laporan-siswa-${Date.now()}.csv"`);
    res.type("text/csv").send(csv);
    return;
  }
  ok(res, data);
});

laporanRouter.get("/nilai", authMiddleware, async (req: any, res) => {
  const format = String(req.query.format || "json");
  const kelasId = req.query.kelasId ? String(req.query.kelasId) : undefined;
  const semesterId = req.query.semesterId ? String(req.query.semesterId) : undefined;
  const periode = req.query.periode ? String(req.query.periode) : undefined;

  const whereSiswa: any = { deletedAt: null };

  if (req.user.role === "GURU") {
    const scope = await guruClassScope(req.user.id);
    if (!scope) return fail(res, 403, "FORBIDDEN", "Profil guru tidak ditemukan");

    if (kelasId) {
      if (scope.kelasIds !== "all" && !scope.kelasIds.includes(kelasId)) {
        return fail(res, 403, "FORBIDDEN", "Anda tidak memiliki akses ke kelas ini");
      }
      whereSiswa.kelasId = kelasId;
    } else {
      if (scope.kelasIds !== "all") {
        whereSiswa.kelasId = { in: scope.kelasIds };
      }
    }
  } else if (kelasId) {
    whereSiswa.kelasId = kelasId;
  }

  // Multi-mapel / crosstab matriks bila kelasId, semesterId, atau periode disertakan, atau untuk format matriks
  if (kelasId || semesterId || periode || req.query.mode === "matrix") {
    const [daftarSiswa, daftarMapel, bobotMap] = await Promise.all([
      prisma.siswa.findMany({
        where: whereSiswa,
        include: {
          kelas: true,
          nilai: {
            where: semesterId ? { semesterId } : periode ? { periode } : undefined,
            include: { mapel: true },
          },
        },
        orderBy: { nama: "asc" },
      }),
      prisma.mataPelajaran.findMany({
        where: { deletedAt: null },
        orderBy: { nama: "asc" },
      }),
      getBobotMap(),
    ]);

    const matrix = daftarSiswa.map((s) => {
      const nilaiMapel: Record<string, number> = {};
      let total = 0;
      let count = 0;
      let allPass = true;

      const groupedByMapel: Record<string, { mapelId: string; items: { jenis: string; nilai: number }[] }> = {};
      for (const n of s.nilai) {
        if (!groupedByMapel[n.mapel.kode]) {
          groupedByMapel[n.mapel.kode] = { mapelId: n.mataPelajaranId, items: [] };
        }
        groupedByMapel[n.mapel.kode].items.push({ jenis: n.jenis, nilai: Number(n.nilai) });
      }

      for (const [kode, entry] of Object.entries(groupedByMapel)) {
        const bobot = bobotMap.byMapel.get(entry.mapelId) ?? bobotMap.global;
        const avg = computeWeightedAverage(entry.items, bobot);
        nilaiMapel[kode] = avg;
        total += avg;
        count++;

        const mapelObj = daftarMapel.find((m) => m.kode === kode);
        const kkmVal = mapelObj ? Number(mapelObj.kkm) : 75.0;
        if (avg < kkmVal) {
          allPass = false;
        }
      }

      const rataRata = count > 0 ? Math.round((total / count) * 100) / 100 : 0;
      const statusKetuntasan = count === 0 ? "Belum Ada Nilai" : allPass ? "Tuntas" : "Tidak Tuntas";

      return {
        id: s.id,
        nama: s.nama,
        nis: s.nis,
        kelas: s.kelas?.nama || "-",
        kelasId: s.kelasId,
        nilaiMapel,
        rataRata,
        statusKetuntasan,
      };
    });

    if (format === "csv") {
      const mapelHeaders = daftarMapel.map((m) => `${m.nama} (${m.kode})`);
      const csvHeaders = ["Nama", "NIS", "Kelas", ...mapelHeaders, "Rata-Rata", "Status Ketuntasan"];
      const csvRows = matrix.map((row) => {
        const scores = daftarMapel.map((m) => (row.nilaiMapel[m.kode] !== undefined ? row.nilaiMapel[m.kode] : "-"));
        return [
          `"${row.nama.replace(/"/g, '""')}"`,
          `"${row.nis}"`,
          `"${row.kelas}"`,
          ...scores,
          row.rataRata,
          `"${row.statusKetuntasan}"`,
        ].join(",");
      });
      const csv = [csvHeaders.join(","), ...csvRows].join("\n");
      res.setHeader("Content-Disposition", `attachment; filename="laporan-nilai-matriks-${Date.now()}.csv"`);
      res.type("text/csv").send(csv);
      return;
    }

    return ok(res, matrix, "Laporan nilai multi-mapel berhasil dimuat", {
      mapelList: daftarMapel.map((m) => ({ id: m.id, kode: m.kode, nama: m.nama, kkm: Number(m.kkm) })),
    });
  }

  // Fallback standar bila tanpa filter
  const whereNilai: any = {};
  if (req.user.role === "GURU") {
    const scope = await guruClassScope(req.user.id);
    if (scope && scope.kelasIds !== "all") {
      whereNilai.siswa = { kelasId: { in: scope.kelasIds }, deletedAt: null };
    }
  }

  const data = await prisma.nilai.findMany({ where: whereNilai, include: { siswa: { include: { kelas: true } }, mapel: true } });
  if (format === "csv") {
    const csv = [
      "Siswa,NIS,Kelas,Mapel,KKM,Nilai,Periode,Status",
      ...data.map((n) => {
        const kkm = Number(n.mapel.kkm);
        const val = Number(n.nilai);
        const status = val >= kkm ? "Tuntas" : "Tidak Tuntas";
        return `"${n.siswa.nama}","${n.siswa.nis}","${n.siswa.kelas?.nama || ""}","${n.mapel.nama}",${kkm},${val},"${n.periode}","${status}"`;
      }),
    ].join("\n");
    res.setHeader("Content-Disposition", `attachment; filename="laporan-nilai-${Date.now()}.csv"`);
    res.type("text/csv").send(csv);
    return;
  }
  ok(res, data);
});

laporanRouter.get("/kehadiran", authMiddleware, async (req: any, res) => {
  const format = String(req.query.format || "json");
  const where: any = {};

  if (req.user.role === "GURU") {
    const scope = await guruClassScope(req.user.id);
    if (!scope) return fail(res, 403, "FORBIDDEN", "Profil guru tidak ditemukan");
    if (scope.kelasIds !== "all") {
      where.siswa = { kelasId: { in: scope.kelasIds }, deletedAt: null };
    }
  }

  const data = await prisma.kehadiran.findMany({ where, include: { siswa: true, mapel: true } });
  if (format === "csv") {
    const csv = ["Siswa,Mapel,Tanggal,Status", ...data.map((k) => `${k.siswa.nama},${k.mapel.nama},${k.tanggal.toISOString()},${k.status}`)].join("\n");
    res.setHeader("Content-Disposition", `attachment; filename="laporan-kehadiran-${Date.now()}.csv"`);
    res.type("text/csv").send(csv);
    return;
  }
  ok(res, data);
});

laporanRouter.get("/prestasi", authMiddleware, async (req: any, res) => {
  const format = String(req.query.format || "json");
  const where: any = {};

  if (req.user.role === "GURU") {
    const scope = await guruClassScope(req.user.id);
    if (!scope) return fail(res, 403, "FORBIDDEN", "Profil guru tidak ditemukan");
    if (scope.kelasIds !== "all") {
      where.siswa = { kelasId: { in: scope.kelasIds }, deletedAt: null };
    }
  }

  const data = await prisma.prestasi.findMany({ where, include: { siswa: true } });
  if (format === "csv") {
    const csv = ["Siswa,Judul,Bidang,Tingkat,Status", ...data.map((p) => `${p.siswa.nama},${p.judul},${p.bidang},${p.tingkat},${p.statusVerifikasi}`)].join("\n");
    res.setHeader("Content-Disposition", `attachment; filename="laporan-prestasi-${Date.now()}.csv"`);
    res.type("text/csv").send(csv);
    return;
  }
  ok(res, data);
});

// Generator PDF Rapor
laporanRouter.get("/pdf/rapor/:siswaId", authMiddleware, async (req: any, res) => {
  const siswaId = String(req.params.siswaId);
  const semesterId = req.query.semesterId ? String(req.query.semesterId) : undefined;
  const periode = req.query.periode ? String(req.query.periode) : undefined;

  if (req.user.role === "GURU") {
    const allowed = await guruCanAccessSiswa(req.user, siswaId);
    if (!allowed) return fail(res, 403, "FORBIDDEN", "Anda tidak memiliki akses ke rapor siswa ini");
  }

  const result = await generateRaporPdfBuffer({
    siswaId,
    semesterId,
    periode,
    onlyPublishedNilai: false,
  });

  if (!result) {
    return fail(res, 404, "NOT_FOUND", "Data siswa tidak ditemukan");
  }

  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="${result.filename}"`);
  res.send(result.buffer);
});
