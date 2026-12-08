import request from "supertest";
import jwt from "jsonwebtoken";
import { app } from "../src/app";
import { prisma } from "../src/config/prisma";
import { env } from "../src/config/env";
import { SURAH_114, JUZ_30 } from "../src/data/quranReference";
import {
  computeProgressStats,
  computeTahfidzNilaiAkhir,
  expandAyatRange,
} from "../src/services/tahfidz.service";

jest.mock("../src/config/prisma", () => {
  const mockPrisma: any = {
    user: { findUnique: jest.fn() },
    guru: { findUnique: jest.fn(), findFirst: jest.fn() },
    siswa: { findUnique: jest.fn(), findMany: jest.fn() },
    kelas: { findMany: jest.fn(), findFirst: jest.fn() },
    penugasanGuru: { findMany: jest.fn(), findFirst: jest.fn() },
    waliSiswa: { findFirst: jest.fn(), findMany: jest.fn() },
    aksesOrtuLog: { create: jest.fn() },
    semester: { findFirst: jest.fn(), findUnique: jest.fn() },
    pengaturanSistem: { findUnique: jest.fn() },
    surah: { findMany: jest.fn(), upsert: jest.fn() },
    juzBatas: { findMany: jest.fn(), upsert: jest.fn() },
    halaqah: { findMany: jest.fn(), findUnique: jest.fn(), create: jest.fn(), update: jest.fn() },
    halaqahAnggota: { findMany: jest.fn(), findFirst: jest.fn(), deleteMany: jest.fn(), createMany: jest.fn() },
    setoranTahfidz: { findMany: jest.fn(), findUnique: jest.fn(), create: jest.fn(), update: jest.fn(), delete: jest.fn(), groupBy: jest.fn() },
    progresAyatHafalan: { findMany: jest.fn(), createMany: jest.fn(), deleteMany: jest.fn(), groupBy: jest.fn() },
    targetTahfidz: { findFirst: jest.fn(), findMany: jest.fn(), create: jest.fn(), update: jest.fn(), delete: jest.fn() },
    $transaction: jest.fn(),
    $disconnect: jest.fn(),
  };
  return { prisma: mockPrisma };
});

describe("Fase 3 — Modul Tahfidz Al-Qur'an", () => {
  const adminId = "10000000-0000-0000-0000-000000000010";
  const guruAId = "10000000-0000-0000-0000-000000000011";
  const guruBId = "10000000-0000-0000-0000-000000000012";
  const ortuAUserId = "10000000-0000-0000-0000-000000000013";

  const guruAGuruId = "20000000-0000-0000-0000-000000000011";
  const guruBGuruId = "20000000-0000-0000-0000-000000000012";
  const kelasAId = "30000000-0000-0000-0000-000000000011";
  const siswaAId = "40000000-0000-0000-0000-000000000011";
  const siswaBId = "40000000-0000-0000-0000-000000000012";
  const semesterId = "50000000-0000-0000-0000-000000000011";
  const halaqahAId = "60000000-0000-0000-0000-000000000011";

  const sign = (userId: string, role: string) =>
    jwt.sign({ userId, role }, env.JWT_SECRET, { algorithm: "HS256", expiresIn: "1h" });

  const tokenAdmin = sign(adminId, "ADMIN");
  const tokenGuruA = sign(guruAId, "GURU");
  const tokenGuruB = sign(guruBId, "GURU");
  const tokenOrtuA = sign(ortuAUserId, "ORANG_TUA");

  const surahRef = SURAH_114.map((s) => ({
    id: s.id,
    nama: s.nama,
    jumlahAyat: s.jumlahAyat,
  }));
  const juzRef = JUZ_30.map((j) => ({ ...j }));

  beforeEach(() => {
    jest.clearAllMocks();

    (prisma.user.findUnique as jest.Mock).mockImplementation(({ where }) => {
      if (where.id === adminId) return Promise.resolve({ id: adminId, role: "ADMIN", isActive: true, mustChangePassword: false });
      if (where.id === guruAId) return Promise.resolve({ id: guruAId, role: "GURU", isActive: true, mustChangePassword: false });
      if (where.id === guruBId) return Promise.resolve({ id: guruBId, role: "GURU", isActive: true, mustChangePassword: false });
      if (where.id === ortuAUserId) return Promise.resolve({ id: ortuAUserId, role: "ORANG_TUA", isActive: true, mustChangePassword: false });
      return Promise.resolve(null);
    });

    (prisma.guru.findUnique as jest.Mock).mockImplementation(({ where }) => {
      if (where.userId === guruAId) return Promise.resolve({ id: guruAGuruId, userId: guruAId, nama: "Ustadz Ahmad" });
      if (where.userId === guruBId) return Promise.resolve({ id: guruBGuruId, userId: guruBId, nama: "Ustadz Budi" });
      return Promise.resolve(null);
    });

    (prisma.semester.findFirst as jest.Mock).mockResolvedValue({
      id: semesterId,
      nama: "GANJIL",
      isAktif: true,
      tahunAjaran: { nama: "2026/2027" },
    });

    (prisma.surah.findMany as jest.Mock).mockResolvedValue(surahRef);
    (prisma.juzBatas.findMany as jest.Mock).mockResolvedValue(juzRef);
    (prisma.pengaturanSistem.findUnique as jest.Mock).mockResolvedValue(null);

    // Guru A mengampu Halaqah A (berisi siswaAId); Guru B tidak mengampu kelas maupun halaqah siswaA
    (prisma.penugasanGuru.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.penugasanGuru.findFirst as jest.Mock).mockResolvedValue(null);
    (prisma.kelas.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.kelas.findFirst as jest.Mock).mockResolvedValue(null);
    (prisma.aksesOrtuLog.create as jest.Mock).mockResolvedValue({});
    (prisma.halaqahAnggota.findFirst as jest.Mock).mockImplementation(({ where }) => {
      if (where.siswaId === siswaAId && where.halaqah?.muhafizId === guruAGuruId) {
        return Promise.resolve({ halaqahId: halaqahAId, siswaId: siswaAId });
      }
      return Promise.resolve(null);
    });
    (prisma.halaqahAnggota.findMany as jest.Mock).mockImplementation(({ where }) => {
      if (where?.halaqah?.muhafizId === guruAGuruId) {
        return Promise.resolve([{ siswaId: siswaAId }]);
      }
      return Promise.resolve([]);
    });

    (prisma.siswa.findUnique as jest.Mock).mockImplementation(({ where }) => {
      if (where.id === siswaAId) {
        return Promise.resolve({
          id: siswaAId,
          nis: "2026101",
          nama: "Hasan Al-Banna",
          kelasId: kelasAId,
          deletedAt: null,
          kelas: { id: kelasAId, nama: "VII-A" },
        });
      }
      if (where.id === siswaBId) {
        return Promise.resolve({
          id: siswaBId,
          nis: "2026102",
          nama: "Zaid Bin Tsabit",
          kelasId: "30000000-0000-0000-0000-000000000099",
          deletedAt: null,
          kelas: { id: "30000000-0000-0000-0000-000000000099", nama: "VIII-B" },
        });
      }
      return Promise.resolve(null);
    });
  });

  describe("Data Referensi Al-Qur'an & Fungsi Perhitungan", () => {
    it("memiliki tepat 114 surah dan 6.236 ayat total serta 30 juz yang akurat", () => {
      expect(SURAH_114).toHaveLength(114);
      const totalSurahAyat = SURAH_114.reduce((sum, s) => sum + s.jumlahAyat, 0);
      expect(totalSurahAyat).toBe(6236);

      expect(JUZ_30).toHaveLength(30);
      const emptyStats = computeProgressStats([], surahRef, juzRef, []);
      const totalJuzAyat = emptyStats.perJuz.reduce((sum, j) => sum + j.totalAyat, 0);
      expect(totalJuzAyat).toBe(6236);
      expect(emptyStats.perJuz[0].totalAyat).toBe(148);
      expect(emptyStats.perJuz[29].totalAyat).toBe(564);
    });

    it("expandAyatRange menghitung rentang lintas surah (78:40 -> 79:5 = 6 ayat) dan menolak batas tidak valid", () => {
      const alFatihah = expandAyatRange(surahRef, 1, 1, 1, 7);
      expect(alFatihah).toHaveLength(7);

      const lintas = expandAyatRange(surahRef, 78, 40, 79, 5);
      expect(lintas).toEqual([
        { surahId: 78, ayat: 40 },
        { surahId: 79, ayat: 1 },
        { surahId: 79, ayat: 2 },
        { surahId: 79, ayat: 3 },
        { surahId: 79, ayat: 4 },
        { surahId: 79, ayat: 5 },
      ]);

      expect(() => expandAyatRange(surahRef, 79, 1, 78, 5)).toThrow();
      expect(() => expandAyatRange(surahRef, 1, 1, 1, 8)).toThrow();
    });

    it("computeTahfidzNilaiAkhir menggunakan bobot default 30/30/40", () => {
      const score = computeTahfidzNilaiAkhir(80, 90, 100, { tajwid: 30, makhraj: 30, kelancaran: 40 });
      expect(score).toBe(91);
    });

    it("computeProgressStats menghitung persentase Juz 1 berdasarkan 148 ayat (bukan 600)", () => {
      // 74 ayat pertama dari Juz 1 (Al-Fatihah 7 ayat + Al-Baqarah 1..67 = 74 ayat)
      const now = new Date();
      const progres = [
        ...Array.from({ length: 7 }, (_, i) => ({ surahId: 1, ayat: i + 1, pertamaLancarAt: now })),
        ...Array.from({ length: 67 }, (_, i) => ({ surahId: 2, ayat: i + 1, pertamaLancarAt: now })),
      ];
      const stats = computeProgressStats(progres, surahRef, juzRef, [now]);
      expect(stats.totalAyat).toBe(74);
      expect(stats.surahTuntas).toBe(1); // Al-Fatihah tuntas
      expect(stats.juzTuntas).toBe(0);
      expect(stats.perJuz[0]).toEqual({
        juz: 1,
        totalAyat: 148,
        ayatHafal: 74,
        persentase: 50,
        status: "SEBAGIAN",
      });
    });
  });

  describe("Transaksi Setoran, Duplikasi Ziyadah, Murajaah Guard, & Rebuild", () => {
    it("mencatat ZIYADAH baru dengan skipDuplicates: true dan menghindari penghitungan ganda", async () => {
      const txMock = {
        setoranTahfidz: { create: jest.fn().mockResolvedValue({ id: "set-1", jumlahAyat: 7, nilaiAkhir: 91 }) },
        progresAyatHafalan: { createMany: jest.fn().mockResolvedValue({ count: 7 }) },
      };
      (prisma.$transaction as jest.Mock).mockImplementation(async (fn) => fn(txMock));

      const res = await request(app)
        .post("/api/tahfidz/setoran")
        .set("Authorization", `Bearer ${tokenGuruA}`)
        .send({
          siswaId: siswaAId,
          halaqahId: halaqahAId,
          tanggal: "2026-12-08",
          jenis: "ZIYADAH",
          surahMulaiId: 1,
          ayatMulai: 1,
          surahSelesaiId: 1,
          ayatSelesai: 7,
          nilaiTajwid: 80,
          nilaiMakhraj: 90,
          nilaiKelancaran: 100,
          status: "LANCAR",
        });

      expect(res.status).toBe(200);
      expect(res.body.data.id).toBe("set-1");
      expect(txMock.progresAyatHafalan.createMany).toHaveBeenCalledWith(
        expect.objectContaining({
          skipDuplicates: true,
        })
      );
      expect(txMock.progresAyatHafalan.createMany.mock.calls[0][0].data).toHaveLength(7);
    });

    it("menolak setoran MURAJAAH pada ayat yang belum pernah dihafalkan (400)", async () => {
      const txMock = {
        progresAyatHafalan: { findMany: jest.fn().mockResolvedValue([]) },
      };
      (prisma.$transaction as jest.Mock).mockImplementation(async (fn) => fn(txMock));

      const res = await request(app)
        .post("/api/tahfidz/setoran")
        .set("Authorization", `Bearer ${tokenGuruA}`)
        .send({
          siswaId: siswaAId,
          tanggal: "2026-12-08",
          jenis: "MURAJAAH",
          surahMulaiId: 78,
          ayatMulai: 1,
          surahSelesaiId: 78,
          ayatSelesai: 10,
          nilaiTajwid: 85,
          nilaiMakhraj: 85,
          nilaiKelancaran: 85,
          status: "LANCAR",
        });

      expect(res.status).toBe(400);
      expect(res.body.error.message).toMatch(/belum dihafal/i);
    });

    it("menghapus setoran membangun ulang progres_ayat_hafalan (rebuildProgres)", async () => {
      (prisma.setoranTahfidz.findUnique as jest.Mock).mockResolvedValue({
        id: "set-del",
        siswaId: siswaAId,
      });

      const txMock = {
        setoranTahfidz: {
          delete: jest.fn().mockResolvedValue({ id: "set-del" }),
          findMany: jest.fn().mockResolvedValue([
            {
              jenis: "ZIYADAH",
              status: "LANCAR",
              tanggal: new Date(),
              surahMulaiId: 114,
              ayatMulai: 1,
              surahSelesaiId: 114,
              ayatSelesai: 6,
            },
          ]),
        },
        progresAyatHafalan: {
          deleteMany: jest.fn().mockResolvedValue({ count: 10 }),
          createMany: jest.fn().mockResolvedValue({ count: 6 }),
        },
      };
      (prisma.$transaction as jest.Mock).mockImplementation(async (fn) => fn(txMock));

      const res = await request(app)
        .delete("/api/tahfidz/setoran/set-del")
        .set("Authorization", `Bearer ${tokenGuruA}`);

      expect(res.status).toBe(200);
      expect(txMock.setoranTahfidz.delete).toHaveBeenCalledWith({ where: { id: "set-del" } });
      expect(txMock.progresAyatHafalan.deleteMany).toHaveBeenCalledWith({ where: { siswaId: siswaAId } });
      expect(txMock.progresAyatHafalan.createMany).toHaveBeenCalledWith(
        expect.objectContaining({
          skipDuplicates: true,
        })
      );
      expect(txMock.progresAyatHafalan.createMany.mock.calls[0][0].data).toHaveLength(6);
    });
  });

  describe("Keamanan, Scope Muhafiz, & Endpoint Orang Tua", () => {
    it("menolak Guru B mengakses progres atau mencatat setoran siswa milik Halaqah Guru A (403)", async () => {
      const resProgres = await request(app)
        .get(`/api/tahfidz/progres/${siswaAId}`)
        .set("Authorization", `Bearer ${tokenGuruB}`);
      expect(resProgres.status).toBe(403);

      const resCreate = await request(app)
        .post("/api/tahfidz/setoran")
        .set("Authorization", `Bearer ${tokenGuruB}`)
        .send({
          siswaId: siswaAId,
          tanggal: "2026-12-08",
          jenis: "ZIYADAH",
          surahMulaiId: 1,
          ayatMulai: 1,
          surahSelesaiId: 1,
          ayatSelesai: 7,
          nilaiTajwid: 85,
          nilaiMakhraj: 85,
          nilaiKelancaran: 85,
          status: "LANCAR",
        });
      expect(resCreate.status).toBe(403);
    });

    it("menolak ORANG_TUA mengakses endpoint /api/tahfidz/* (default-deny 403)", async () => {
      const r1 = await request(app).get("/api/tahfidz/surah").set("Authorization", `Bearer ${tokenOrtuA}`);
      const r2 = await request(app).get(`/api/tahfidz/progres/${siswaAId}`).set("Authorization", `Bearer ${tokenOrtuA}`);
      expect(r1.status).toBe(403);
      expect(r2.status).toBe(403);
    });

    it("menolak GURU mengelola anggota halaqah jika TAHFIDZ_MUHAFIZ_KELOLA_ANGGOTA=false (default)", async () => {
      (prisma.halaqah.findUnique as jest.Mock).mockResolvedValue({
        id: halaqahAId,
        muhafizId: guruAGuruId,
        deletedAt: null,
      });

      const res = await request(app)
        .put(`/api/tahfidz/halaqah/${halaqahAId}/anggota`)
        .set("Authorization", `Bearer ${tokenGuruA}`)
        .send({ siswaIds: [siswaAId] });

      expect(res.status).toBe(403);
    });

    it("GET /api/tahfidz/progres/:siswaId bersifat PURE READ (tanpa write DB)", async () => {
      (prisma.progresAyatHafalan.findMany as jest.Mock).mockResolvedValue([
        { surahId: 1, ayat: 1, pertamaLancarAt: new Date() },
        { surahId: 1, ayat: 2, pertamaLancarAt: new Date() },
      ]);
      (prisma.setoranTahfidz.findMany as jest.Mock).mockResolvedValue([]);
      (prisma.targetTahfidz.findFirst as jest.Mock).mockResolvedValue({ targetAyat: 50, keterangan: "Target" });

      const res = await request(app)
        .get(`/api/tahfidz/progres/${siswaAId}`)
        .set("Authorization", `Bearer ${tokenGuruA}`);

      expect(res.status).toBe(200);
      expect(res.body.data.totalAyat).toBe(2);
      expect(res.body.data.target).toEqual({
        targetAyat: 50,
        capaianAyat: 2,
        persentaseTarget: 4,
        keterangan: "Target",
      });
      expect(prisma.progresAyatHafalan.createMany).not.toHaveBeenCalled();
      expect(prisma.progresAyatHafalan.deleteMany).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it("GET /api/ortu/anak/:siswaId/tahfidz menampilkan progres tanpa peringkat antarsiswa", async () => {
      (prisma.waliSiswa.findFirst as jest.Mock).mockResolvedValue({
        id: "w-1",
        userId: ortuAUserId,
        siswaId: siswaAId,
        siswa: { id: siswaAId, deletedAt: null },
      });
      (prisma.progresAyatHafalan.findMany as jest.Mock).mockResolvedValue([
        { surahId: 1, ayat: 1, pertamaLancarAt: new Date() },
        { surahId: 1, ayat: 2, pertamaLancarAt: new Date() },
      ]);
      (prisma.setoranTahfidz.findMany as jest.Mock).mockResolvedValue([]);
      (prisma.targetTahfidz.findFirst as jest.Mock).mockResolvedValue(null);

      const res = await request(app)
        .get(`/api/ortu/anak/${siswaAId}/tahfidz`)
        .set("Authorization", `Bearer ${tokenOrtuA}`);

      expect(res.status).toBe(200);
      expect(res.body.data.totalAyat).toBe(2);
      expect(res.body.data.perJuz).toHaveLength(30);
      expect(res.body.data.ranking).toBeUndefined();
      expect(prisma.aksesOrtuLog.create).toHaveBeenCalled();
    });
  });
});
