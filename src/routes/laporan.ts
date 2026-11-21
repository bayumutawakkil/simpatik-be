import { createRouter, ok, fail } from "../lib/response";
import { prisma } from "../config/prisma";
import { authMiddleware } from "../middleware/auth";
import { requireRole } from "../middleware/roles";
import { guruClassScope, guruCanAccessSiswa, guruCanAccessKelas } from "../middleware/scope";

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

  // Multi-mapel / crosstab matriks bila kelasId atau periode disertakan, atau untuk format matriks
  if (kelasId || periode || req.query.mode === "matrix") {
    const [daftarSiswa, daftarMapel] = await Promise.all([
      prisma.siswa.findMany({
        where: whereSiswa,
        include: {
          kelas: true,
          nilai: {
            where: periode ? { periode } : undefined,
            include: { mapel: true },
          },
        },
        orderBy: { nama: "asc" },
      }),
      prisma.mataPelajaran.findMany({
        where: { deletedAt: null },
        orderBy: { nama: "asc" },
      }),
    ]);

    const matrix = daftarSiswa.map((s) => {
      const nilaiMapel: Record<string, number> = {};
      let total = 0;
      let count = 0;
      let allPass = true;

      const groupedByMapel: Record<string, number[]> = {};
      for (const n of s.nilai) {
        if (!groupedByMapel[n.mapel.kode]) {
          groupedByMapel[n.mapel.kode] = [];
        }
        groupedByMapel[n.mapel.kode].push(Number(n.nilai));
      }

      for (const [kode, scores] of Object.entries(groupedByMapel)) {
        const avg = Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 100) / 100;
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
  const periode = req.query.periode ? String(req.query.periode) : undefined;

  if (req.user.role === "GURU") {
    const allowed = await guruCanAccessSiswa(req.user, siswaId);
    if (!allowed) return fail(res, 403, "FORBIDDEN", "Anda tidak memiliki akses ke rapor siswa ini");
  }

  const siswa = await prisma.siswa.findUnique({
    where: { id: siswaId },
    include: {
      kelas: { include: { waliKelas: true } },
      nilai: {
        where: periode ? { periode } : undefined,
        include: { mapel: true },
        orderBy: { createdAt: "asc" },
      },
      kehadiran: true,
      prestasi: {
        where: { statusVerifikasi: "DIVERIFIKASI" },
        orderBy: { tanggalPerolehan: "desc" },
      },
    },
  });

  if (!siswa || siswa.deletedAt) {
    return fail(res, 404, "NOT_FOUND", "Data siswa tidak ditemukan");
  }

  // Hitung Kehadiran
  const totalPresensi = siswa.kehadiran.length;
  const hadirCount = siswa.kehadiran.filter((k) => k.status === "HADIR").length;
  const sakitCount = siswa.kehadiran.filter((k) => k.status === "SAKIT").length;
  const izinCount = siswa.kehadiran.filter((k) => k.status === "IZIN").length;
  const alpaCount = siswa.kehadiran.filter((k) => k.status === "ALPA").length;
  const persenHadir = totalPresensi > 0 ? Math.round((hadirCount / totalPresensi) * 100) : 100;

  // Kelompokkan Nilai per Mapel
  const mapelMap: Record<string, { kode: string; nama: string; kkm: number; scores: number[] }> = {};
  for (const n of siswa.nilai) {
    if (!mapelMap[n.mataPelajaranId]) {
      mapelMap[n.mataPelajaranId] = {
        kode: n.mapel.kode,
        nama: n.mapel.nama,
        kkm: Number(n.mapel.kkm),
        scores: [],
      };
    }
    mapelMap[n.mataPelajaranId].scores.push(Number(n.nilai));
  }

  // Siapkan Baris Tabel Nilai
  const nilaiRows = Object.values(mapelMap).map((m, idx) => {
    const avg = Math.round((m.scores.reduce((a, b) => a + b, 0) / m.scores.length) * 100) / 100;
    const tuntas = avg >= m.kkm;
    return [
      { text: String(idx + 1), alignment: "center" },
      { text: m.nama },
      { text: String(m.kkm), alignment: "center" },
      { text: String(avg), alignment: "center", bold: true },
      { text: tuntas ? "TUNTAS" : "TIDAK TUNTAS", alignment: "center", bold: true, color: tuntas ? "#15803d" : "#b91c1c" },
    ];
  });

  if (nilaiRows.length === 0) {
    nilaiRows.push([
      { text: "-", alignment: "center" },
      { text: "Belum ada catatan nilai untuk periode ini" },
      { text: "-", alignment: "center" },
      { text: "-", alignment: "center" },
      { text: "-", alignment: "center", bold: false, color: "#64748b" },
    ]);
  }

  // Baris Prestasi
  const prestasiRows = siswa.prestasi.map((p, idx) => [
    { text: String(idx + 1), alignment: "center" },
    { text: p.judul, bold: true },
    { text: `${p.bidang} / Tingkat ${p.tingkat}` },
    { text: p.peringkat || "Partisipasi", alignment: "center" },
  ]);

  if (prestasiRows.length === 0) {
    prestasiRows.push([
      { text: "-", alignment: "center" },
      { text: "Belum ada catatan prestasi terverifikasi", bold: false },
      { text: "-" },
      { text: "-", alignment: "center" },
    ]);
  }

  // Buat Dokumen PDF dengan PdfPrinter
  const PdfPrinter = require("pdfmake");
  const fonts = {
    Roboto: {
      normal: "Helvetica",
      bold: "Helvetica-Bold",
      italics: "Helvetica-Oblique",
      bolditalics: "Helvetica-BoldOblique",
    },
  };
  const printer = new PdfPrinter(fonts);

  const docDefinition: any = {
    pageSize: "A4",
    pageMargins: [36, 36, 36, 36],
    content: [
      // KOP SURAT RESMI
      {
        stack: [
          { text: "YAYASAN ISHLAHUL UMMAH SAWAHLUNTO", fontSize: 13, bold: true, alignment: "center", color: "#1e3a8a" },
          { text: "SDIT ISHLAHUL UMMAH KOTA SAWAHLUNTO", fontSize: 16, bold: true, alignment: "center", color: "#0f172a" },
          { text: "Sistem Informasi Manajemen Data Akademik Siswa (SIMPATIK)", fontSize: 9, italics: true, alignment: "center", color: "#64748b" },
          { text: "Alamat: Kota Sawahlunto, Sumatera Barat | Telp: (0754) 61234 | Email: info@simpatik.sch.id", fontSize: 8, alignment: "center", color: "#64748b" },
        ],
      },
      {
        canvas: [{ type: "line", x1: 0, y1: 8, x2: 523, y2: 8, lineWidth: 2, lineColor: "#1e3a8a" }],
        margin: [0, 0, 0, 16],
      },

      // JUDUL RAPOR
      {
        text: "LAPORAN HASIL PERKEMBANGAN BELAJAR SISWA",
        fontSize: 12,
        bold: true,
        alignment: "center",
        decoration: "underline",
        margin: [0, 0, 0, 14],
      },

      // BIODATA SISWA
      {
        table: {
          widths: [100, 160, 100, 150],
          body: [
            [
              { text: "Nama Siswa", bold: true, fontSize: 9 },
              { text: `: ${siswa.nama}`, fontSize: 9 },
              { text: "Tahun Ajaran", bold: true, fontSize: 9 },
              { text: `: ${siswa.kelas?.tahunAjaran || "2024/2025"}`, fontSize: 9 },
            ],
            [
              { text: "Nomor Induk (NIS)", bold: true, fontSize: 9 },
              { text: `: ${siswa.nis}`, fontSize: 9 },
              { text: "Kelas", bold: true, fontSize: 9 },
              { text: `: ${siswa.kelas?.nama || "Belum ditempatkan"}`, fontSize: 9 },
            ],
            [
              { text: "Wali Kelas", bold: true, fontSize: 9 },
              { text: `: ${siswa.kelas?.waliKelas?.nama || "Belum ditentukan"}`, fontSize: 9 },
              { text: "Periode Evaluasi", bold: true, fontSize: 9 },
              { text: `: ${periode || "Semester Genap"}`, fontSize: 9 },
            ],
          ],
        },
        layout: "noBorders",
        margin: [0, 0, 0, 14],
      },

      // SEKSI A: NILAI CAPAIAN AKADEMIK
      { text: "A. Capaian Nilai Akademik (Multi-Mata Pelajaran)", fontSize: 10, bold: true, margin: [0, 6, 0, 6] },
      {
        table: {
          headerRows: 1,
          widths: [25, "*", 50, 60, 85],
          body: [
            [
              { text: "No", style: "tableHeader", alignment: "center" },
              { text: "Mata Pelajaran", style: "tableHeader" },
              { text: "KKM", style: "tableHeader", alignment: "center" },
              { text: "Nilai Akhir", style: "tableHeader", alignment: "center" },
              { text: "Keterangan", style: "tableHeader", alignment: "center" },
            ],
            ...nilaiRows,
          ],
        },
        layout: {
          fillColor: (rowIndex: number) => (rowIndex === 0 ? "#f1f5f9" : null),
        },
        margin: [0, 0, 0, 12],
      },

      // SEKSI B: KEHADIRAN SISWA
      { text: "B. Rekapitulasi Presensi & Kehadiran", fontSize: 10, bold: true, margin: [0, 4, 0, 6] },
      {
        table: {
          widths: ["*", "*", "*", "*", "*"],
          body: [
            [
              { text: `Hadir: ${hadirCount} hari`, alignment: "center", fontSize: 9 },
              { text: `Sakit: ${sakitCount} hari`, alignment: "center", fontSize: 9 },
              { text: `Izin: ${izinCount} hari`, alignment: "center", fontSize: 9 },
              { text: `Tanpa Keterangan: ${alpaCount} hari`, alignment: "center", fontSize: 9 },
              { text: `Persentase: ${persenHadir}%`, alignment: "center", bold: true, fontSize: 9, color: persenHadir >= 75 ? "#15803d" : "#b91c1c" },
            ],
          ],
        },
        layout: "lightHorizontalLines",
        margin: [0, 0, 0, 12],
      },

      // SEKSI C: PRESTASI & PENGHARGAAN
      { text: "C. Catatan Prestasi & Penghargaan Siswa", fontSize: 10, bold: true, margin: [0, 4, 0, 6] },
      {
        table: {
          headerRows: 1,
          widths: [25, "*", 140, 90],
          body: [
            [
              { text: "No", style: "tableHeader", alignment: "center" },
              { text: "Nama Kompetisi / Penghargaan", style: "tableHeader" },
              { text: "Bidang & Tingkat", style: "tableHeader" },
              { text: "Hasil / Peringkat", style: "tableHeader", alignment: "center" },
            ],
            ...prestasiRows,
          ],
        },
        layout: {
          fillColor: (rowIndex: number) => (rowIndex === 0 ? "#f1f5f9" : null),
        },
        margin: [0, 0, 0, 20],
      },

      // TANDA TANGAN
      {
        columns: [
          {
            width: "*",
            stack: [
              { text: "Mengetahui,", fontSize: 9, alignment: "center" },
              { text: "Orang Tua / Wali Siswa", fontSize: 9, alignment: "center" },
              { text: "\n\n\n\n( ......................................... )", fontSize: 9, alignment: "center" },
            ],
          },
          {
            width: "*",
            stack: [
              { text: `Sawahlunto, ${new Date().toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" })}`, fontSize: 9, alignment: "center" },
              { text: "Wali Kelas,", fontSize: 9, alignment: "center" },
              { text: `\n\n\n\n( ${siswa.kelas?.waliKelas?.nama || "........................................."} )`, fontSize: 9, alignment: "center", bold: true },
              { text: `NIP. ${siswa.kelas?.waliKelas?.nip || "—"}`, fontSize: 8, alignment: "center", color: "#64748b" },
            ],
          },
        ],
      },
    ],
    styles: {
      tableHeader: {
        fontSize: 9,
        bold: true,
        color: "#0f172a",
      },
    },
    defaultStyle: {
      fontSize: 9,
    },
  };

  const pdfDoc = printer.createPdfKitDocument(docDefinition);
  const chunks: Buffer[] = [];
  pdfDoc.on("data", (chunk: Buffer) => chunks.push(chunk));
  pdfDoc.on("end", () => {
    const result = Buffer.concat(chunks);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="Rapor-${siswa.nis}-${siswa.nama.replace(/\s+/g, "_")}.pdf"`);
    res.send(result);
  });
  pdfDoc.end();
});
