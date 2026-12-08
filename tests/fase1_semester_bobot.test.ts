import request from "supertest";
import jwt from "jsonwebtoken";
import { app } from "../src/app";
import { prisma } from "../src/config/prisma";
import { env } from "../src/config/env";
import { computeWeightedAverage } from "../src/services/academic.service";

jest.mock("../src/config/prisma", () => {
  const mockPrisma: any = {
    user: { findUnique: jest.fn() },
    tahunAjaran: { findMany: jest.fn(), create: jest.fn(), findUnique: jest.fn() },
    semester: { findMany: jest.fn(), findFirst: jest.fn(), findUnique: jest.fn(), updateMany: jest.fn(), update: jest.fn() },
    kelas: { findUnique: jest.fn() },
    siswa: { findMany: jest.fn(), updateMany: jest.fn() },
    riwayatKelasSiswa: { findMany: jest.fn(), upsert: jest.fn() },
    bobotNilai: { findMany: jest.fn(), findFirst: jest.fn(), create: jest.fn(), update: jest.fn(), upsert: jest.fn() },
    nilai: { groupBy: jest.fn(), findMany: jest.fn() },
    pengaturanSistem: { findUnique: jest.fn() },
    $disconnect: jest.fn(),
  };
  mockPrisma.$transaction = jest.fn(async (cb: any) => cb(mockPrisma));
  return { prisma: mockPrisma };
});

describe("Fase 1 — Tahun Ajaran, Semester, Riwayat Kelas, & Bobot Nilai", () => {
  const adminId = "00000000-0000-0000-0000-000000000001";
  const adminToken = jwt.sign({ userId: adminId, role: "ADMIN" }, env.JWT_SECRET, {
    algorithm: "HS256",
    expiresIn: "1h",
  });

  beforeEach(() => {
    jest.clearAllMocks();
    (prisma.user.findUnique as jest.Mock).mockResolvedValue({
      id: adminId,
      role: "ADMIN",
      isActive: true,
    });
  });

  describe("computeWeightedAverage", () => {
    it("menghitung rata-rata tertimbang dengan bobot default 20/20/30/30", () => {
      const avg = computeWeightedAverage([
        { jenis: "HARIAN", nilai: 80 }, // 20% = 16
        { jenis: "TUGAS", nilai: 90 },  // 20% = 18
        { jenis: "UTS", nilai: 70 },    // 30% = 21
        { jenis: "UAS", nilai: 100 },   // 30% = 30 -> total 85
      ]);
      expect(avg).toBe(85);
    });

    it("menormalisasi bobot saat hanya sebagian jenis nilai terisi", () => {
      const avg = computeWeightedAverage(
        [
          { jenis: "HARIAN", nilai: 80 },
          { jenis: "UAS", nilai: 90 },
        ],
        { harian: 20, tugas: 20, uts: 30, uas: 30 }
      );
      // (80*20 + 90*30) / (20+30) = (1600 + 2700) / 50 = 86
      expect(avg).toBe(86);
    });
  });

  describe("Semester Aktif Tunggal", () => {
    it("POST /api/semester/:id/aktifkan menonaktifkan semester lain secara atomik", async () => {
      const targetId = "11111111-1111-1111-1111-111111111111";
      (prisma.semester.findUnique as jest.Mock).mockResolvedValue({ id: targetId, nama: "GENAP" });
      (prisma.semester.updateMany as jest.Mock).mockResolvedValue({ count: 1 });
      (prisma.semester.update as jest.Mock).mockResolvedValue({ id: targetId, nama: "GENAP", isAktif: true });

      const res = await request(app)
        .post(`/api/semester/${targetId}/aktifkan`)
        .set("Authorization", `Bearer ${adminToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data.isAktif).toBe(true);
      expect(prisma.semester.updateMany).toHaveBeenCalledWith({
        where: { isAktif: true },
        data: { isAktif: false },
      });
    });
  });

  describe("Naik Kelas & Riwayat Kelas", () => {
    it("POST /api/riwayat-kelas/naik-kelas memperbarui kelasId dan menyimpan riwayat", async () => {
      const s1 = "22222222-2222-2222-2222-222222222221";
      const s2 = "22222222-2222-2222-2222-222222222222";
      const targetKelasId = "33333333-3333-3333-3333-333333333333";
      const targetSemesterId = "44444444-4444-4444-4444-444444444444";

      (prisma.kelas.findUnique as jest.Mock).mockResolvedValue({ id: targetKelasId, deletedAt: null });
      (prisma.semester.findUnique as jest.Mock).mockResolvedValue({ id: targetSemesterId });
      (prisma.riwayatKelasSiswa.upsert as jest.Mock).mockImplementation(({ create }) => Promise.resolve(create));
      (prisma.siswa.updateMany as jest.Mock).mockResolvedValue({ count: 2 });

      const res = await request(app)
        .post("/api/riwayat-kelas/naik-kelas")
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ siswaIds: [s1, s2], targetKelasId, targetSemesterId });

      expect(res.status).toBe(200);
      expect(res.body.data.totalDipindahkan).toBe(2);
      expect(prisma.riwayatKelasSiswa.upsert).toHaveBeenCalledTimes(2);
      expect(prisma.siswa.updateMany).toHaveBeenCalledWith({
        where: { id: { in: [s1, s2] }, deletedAt: null },
        data: { kelasId: targetKelasId },
      });
    });
  });

  describe("Bobot Nilai", () => {
    it("PUT /api/bobot-nilai menolak total bobot selain 100 (400)", async () => {
      const res = await request(app)
        .put("/api/bobot-nilai")
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ harian: 30, tugas: 30, uts: 30, uas: 30 });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
    });

    it("PUT /api/bobot-nilai menyimpan bobot global dengan total 100 (200)", async () => {
      (prisma.bobotNilai.findFirst as jest.Mock).mockResolvedValue(null);
      (prisma.bobotNilai.create as jest.Mock).mockResolvedValue({
        id: "b-1",
        mataPelajaranId: null,
        harian: 15,
        tugas: 25,
        uts: 30,
        uas: 30,
      });

      const res = await request(app)
        .put("/api/bobot-nilai")
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ harian: 15, tugas: 25, uts: 30, uas: 30 });

      expect(res.status).toBe(200);
      expect(res.body.data.harian).toBe(15);
    });
  });

  describe("Monitoring Penurunan Semester Sebelumnya", () => {
    it("GET /api/monitoring/penurunan?semesterId= membandingkan terhadap semester sebelumnya", async () => {
      const sem1 = "11111111-1111-1111-1111-111111111111";
      const sem2 = "11111111-1111-1111-1111-111111111112";
      (prisma.semester.findMany as jest.Mock).mockResolvedValue([
        { id: sem1, nama: "GANJIL", tahunAjaran: { nama: "2026/2027" } },
        { id: sem2, nama: "GENAP", tahunAjaran: { nama: "2026/2027" } },
      ]);
      (prisma.siswa.findMany as jest.Mock).mockResolvedValue([{ id: "s-1", nama: "Aulia" }]);
      (prisma.pengaturanSistem.findUnique as jest.Mock).mockResolvedValue({ nilai: "10" });
      (prisma.nilai.groupBy as jest.Mock)
        .mockResolvedValueOnce([{ siswaId: "s-1", _avg: { nilai: 70 } }])  // cur (sem2)
        .mockResolvedValueOnce([{ siswaId: "s-1", _avg: { nilai: 85 } }]); // prev (sem1)

      const res = await request(app)
        .get(`/api/monitoring/penurunan?semesterId=${sem2}`)
        .set("Authorization", `Bearer ${adminToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data).toEqual([{ siswaId: "s-1", nama: "Aulia", penurunan: 15 }]);
      expect(prisma.nilai.groupBy).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ where: { siswaId: { in: ["s-1"] }, semesterId: sem2 } })
      );
      expect(prisma.nilai.groupBy).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ where: { siswaId: { in: ["s-1"] }, semesterId: sem1 } })
      );
    });
  });
});
