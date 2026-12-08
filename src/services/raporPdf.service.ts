import { prisma } from "../config/prisma";
import { computeWeightedAverage, getBobotMap } from "./academic.service";
import { getSiswaTahfidzProgress } from "./tahfidz.service";

export type GenerateRaporOptions = {
  siswaId: string;
  semesterId?: string;
  periode?: string;
  onlyPublishedNilai?: boolean;
};

export async function generateRaporPdfBuffer({
  siswaId,
  semesterId,
  periode,
  onlyPublishedNilai = false,
}: GenerateRaporOptions): Promise<{ buffer: Buffer; filename: string } | null> {
  const nilaiWhere: any = semesterId ? { semesterId } : periode ? { periode } : {};
  if (onlyPublishedNilai) {
    nilaiWhere.isPublished = true;
  }

  const [siswa, bobotMap, semesterObj, tahfidzProgress] = await Promise.all([
    prisma.siswa.findUnique({
      where: { id: siswaId },
      include: {
        kelas: { include: { waliKelas: true } },
        nilai: {
          where: Object.keys(nilaiWhere).length ? nilaiWhere : undefined,
          include: { mapel: true },
          orderBy: { createdAt: "asc" },
        },
        kehadiran: {
          where: semesterId ? { semesterId } : undefined,
        },
        prestasi: {
          where: {
            statusVerifikasi: "DIVERIFIKASI",
            ...(semesterId ? { semesterId } : {}),
          },
          orderBy: { tanggalPerolehan: "desc" },
        },
        catatanPerkembangan: {
          where: {
            ...(semesterId ? { semesterId } : {}),
            ...(onlyPublishedNilai ? { visibleToParent: true } : {}),
          },
          orderBy: { tanggal: "desc" },
        },
      },
    }),
    getBobotMap(),
    semesterId
      ? prisma.semester.findUnique({ where: { id: semesterId }, include: { tahunAjaran: true } })
      : Promise.resolve(null),
    getSiswaTahfidzProgress(siswaId, semesterId, false).catch(() => null),
  ]);

  if (!siswa || siswa.deletedAt) {
    return null;
  }

  const totalPresensi = siswa.kehadiran.length;
  const hadirCount = siswa.kehadiran.filter((k) => k.status === "HADIR").length;
  const sakitCount = siswa.kehadiran.filter((k) => k.status === "SAKIT").length;
  const izinCount = siswa.kehadiran.filter((k) => k.status === "IZIN").length;
  const alpaCount = siswa.kehadiran.filter((k) => k.status === "ALPA").length;
  const persenHadir = totalPresensi > 0 ? Math.round((hadirCount / totalPresensi) * 100) : 100;

  const mapelMap: Record<string, { kode: string; nama: string; kkm: number; items: { jenis: string; nilai: number }[] }> = {};
  for (const n of siswa.nilai) {
    if (!mapelMap[n.mataPelajaranId]) {
      mapelMap[n.mataPelajaranId] = {
        kode: n.mapel.kode,
        nama: n.mapel.nama,
        kkm: Number(n.mapel.kkm),
        items: [],
      };
    }
    mapelMap[n.mataPelajaranId].items.push({ jenis: n.jenis, nilai: Number(n.nilai) });
  }

  const nilaiRows = Object.entries(mapelMap).map(([mapelId, m], idx) => {
    const bobot = bobotMap.byMapel.get(mapelId) ?? bobotMap.global;
    const avg = computeWeightedAverage(m.items, bobot);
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
      {
        text: "LAPORAN HASIL PERKEMBANGAN BELAJAR SISWA",
        fontSize: 12,
        bold: true,
        alignment: "center",
        decoration: "underline",
        margin: [0, 0, 0, 14],
      },
      {
        table: {
          widths: [100, 160, 100, 150],
          body: [
            [
              { text: "Nama Siswa", bold: true, fontSize: 9 },
              { text: `: ${siswa.nama}`, fontSize: 9 },
              { text: "Tahun Ajaran", bold: true, fontSize: 9 },
              { text: `: ${semesterObj?.tahunAjaran?.nama || siswa.kelas?.tahunAjaran || "2026/2027"}`, fontSize: 9 },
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
              { text: `: ${semesterObj ? `Semester ${semesterObj.nama}` : periode || "Semester Aktif"}`, fontSize: 9 },
            ],
          ],
        },
        layout: "noBorders",
        margin: [0, 0, 0, 14],
      },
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
        margin: [0, 0, 0, 12],
      },
      { text: "D. Capaian Tahfidz Al-Qur'an", fontSize: 10, bold: true, margin: [0, 4, 0, 6] },
      {
        table: {
          widths: ["*", "*", "*", "*"],
          body: [
            [
              { text: `Total Ayat Hafal: ${tahfidzProgress?.totalAyat ?? 0}`, fontSize: 9, alignment: "center" },
              { text: `Capaian: ${tahfidzProgress?.persentaseTotal ?? 0}%`, fontSize: 9, alignment: "center" },
              { text: `Juz Tuntas: ${tahfidzProgress?.juzTuntas ?? 0} / 30`, fontSize: 9, alignment: "center" },
              {
                text: tahfidzProgress?.target
                  ? `Target Semester: ${tahfidzProgress.target.capaianAyat}/${tahfidzProgress.target.targetAyat} ayat (${tahfidzProgress.target.persentaseTarget}%)`
                  : `Surah Tuntas: ${tahfidzProgress?.surahTuntas ?? 0}`,
                fontSize: 9,
                alignment: "center",
              },
            ],
          ],
        },
        layout: "lightHorizontalLines",
        margin: [0, 0, 0, 8],
      },
      ...(tahfidzProgress?.riwayatTerakhir?.length
        ? [
            {
              table: {
                headerRows: 1,
                widths: [65, 55, "*", 45, 50, 75],
                body: [
                  [
                    { text: "Tanggal", style: "tableHeader" },
                    { text: "Jenis", style: "tableHeader" },
                    { text: "Rentang Surah & Ayat", style: "tableHeader" },
                    { text: "Ayat", style: "tableHeader", alignment: "center" },
                    { text: "Nilai", style: "tableHeader", alignment: "center" },
                    { text: "Status", style: "tableHeader", alignment: "center" },
                  ],
                  ...tahfidzProgress.riwayatTerakhir.slice(0, 5).map((r) => [
                    { text: new Date(r.tanggal).toLocaleDateString("id-ID"), fontSize: 8 },
                    { text: r.jenis, fontSize: 8 },
                    { text: `${r.surahMulaiNama || r.surahMulaiId}:${r.ayatMulai} - ${r.surahSelesaiNama || r.surahSelesaiId}:${r.ayatSelesai}`, fontSize: 8 },
                    { text: String(r.jumlahAyat), fontSize: 8, alignment: "center" },
                    { text: String(r.nilaiAkhir), fontSize: 8, alignment: "center" },
                    { text: r.status, fontSize: 8, alignment: "center" },
                  ]),
                ],
              },
              layout: {
                fillColor: (rowIndex: number) => (rowIndex === 0 ? "#f1f5f9" : null),
              },
              margin: [0, 0, 0, 20],
            },
          ]
        : [{ text: "Belum ada setoran tahfidz pada periode ini.", fontSize: 8, color: "#64748b", margin: [0, 0, 0, 16] }]),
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
  const buffer = await new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    pdfDoc.on("data", (chunk: Buffer) => chunks.push(chunk));
    pdfDoc.on("end", () => resolve(Buffer.concat(chunks)));
    pdfDoc.on("error", reject);
    pdfDoc.end();
  });

  return {
    buffer,
    filename: `Rapor-${siswa.nis}-${siswa.nama.replace(/\s+/g, "_")}.pdf`,
  };
}
