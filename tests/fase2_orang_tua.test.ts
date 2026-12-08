import request from "supertest";
import jwt from "jsonwebtoken";
import { app } from "../src/app";
import { prisma } from "../src/config/prisma";
import { env } from "../src/config/env";

jest.mock("../src/config/prisma", () => {
  const mockPrisma: any = {
    user: { findUnique: jest.fn(), create: jest.fn(), findMany: jest.fn() },
    siswa: { findUnique: jest.fn(), findMany: jest.fn() },
    guru: { findUnique: jest.fn() },
    waliSiswa: { findFirst: jest.fn(), findMany: jest.fn(), create: jest.fn(), upsert: jest.fn(), delete: jest.fn() },
    aksesOrtuLog: { create: jest.fn() },
    nilai: { findMany: jest.fn(), groupBy: jest.fn() },
    kehadiran: { findMany: jest.fn(), groupBy: jest.fn() },
    prestasi: { findMany: jest.fn(), count: jest.fn() },
    catatanPerkembangan: { findMany: jest.fn() },
    riwayatKelasSiswa: { findUnique: jest.fn(), upsert: jest.fn() },
    bobotNilai: { findMany: jest.fn() },
    semester: { findFirst: jest.fn(), findUnique: jest.fn() },
    pengaturanSistem: { findUnique: jest.fn() },
    notifikasi: { findMany: jest.fn(), findUnique: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
    $disconnect: jest.fn(),
  };
  return { prisma: mockPrisma };
});

describe("Fase 2 — Modul Orang Tua (Default-Deny, Isolasi, & Visibilitas)", () => {
  const ortuAUserId = "10000000-0000-0000-0000-000000000001";
  const ortuMustChangeId = "10000000-0000-0000-0000-000000000002";
  const adminId = "10000000-0000-0000-0000-000000000003";
  const guruId = "10000000-0000-0000-0000-000000000004";
  const kepsekId = "10000000-0000-0000-0000-000000000005";

  const anakAId = "20000000-0000-0000-0000-000000000001";
  const anakBId = "20000000-0000-0000-0000-000000000002";
  const semesterId = "30000000-0000-0000-0000-000000000001";

  const sign = (userId: string, role: string) =>
    jwt.sign({ userId, role }, env.JWT_SECRET, { algorithm: "HS256", expiresIn: "1h" });

  const tokenOrtuA = sign(ortuAUserId, "ORANG_TUA");
  const tokenOrtuMustChange = sign(ortuMustChangeId, "ORANG_TUA");
  const tokenAdmin = sign(adminId, "ADMIN");
  const tokenGuru = sign(guruId, "GURU");
  const tokenKepsek = sign(kepsekId, "KEPSEK");

  beforeEach(() => {
    jest.clearAllMocks();

    (prisma.user.findUnique as jest.Mock).mockImplementation(({ where }) => {
      if (where.id === ortuAUserId) {
        return Promise.resolve({ id: ortuAUserId, role: "ORANG_TUA", isActive: true, mustChangePassword: false });
      }
      if (where.id === ortuMustChangeId) {
        return Promise.resolve({ id: ortuMustChangeId, role: "ORANG_TUA", isActive: true, mustChangePassword: true });
      }
      if (where.id === adminId) {
        return Promise.resolve({ id: adminId, role: "ADMIN", isActive: true, mustChangePassword: false });
      }
      if (where.id === guruId) {
        return Promise.resolve({ id: guruId, role: "GURU", isActive: true, mustChangePassword: false });
      }
      if (where.id === kepsekId) {
        return Promise.resolve({ id: kepsekId, role: "KEPSEK", isActive: true, mustChangePassword: false });
      }
      return Promise.resolve(null);
    });

    // Ortu A hanya wali dari Anak A
    (prisma.waliSiswa.findFirst as jest.Mock).mockImplementation(({ where }) => {
      if (where.userId === ortuAUserId && where.siswaId === anakAId) {
        return Promise.resolve({ id: "wali-1" });
      }
      return Promise.resolve(null);
    });

    (prisma.aksesOrtuLog.create as jest.Mock).mockResolvedValue({ id: "log-1" });
    (prisma.bobotNilai.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.semester.findFirst as jest.Mock).mockResolvedValue({ id: semesterId, nama: "GANJIL", tahunAjaran: { nama: "2026/2027" } });
    (prisma.semester.findUnique as jest.Mock).mockResolvedValue({ id: semesterId, nama: "GANJIL", tahunAjaran: { nama: "2026/2027" } });
    (prisma.pengaturanSistem.findUnique as jest.Mock).mockResolvedValue(null);
    (prisma.nilai.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.kehadiran.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.prestasi.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.prestasi.count as jest.Mock).mockResolvedValue(0);
    (prisma.catatanPerkembangan.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.riwayatKelasSiswa.findUnique as jest.Mock).mockResolvedValue({ raporTerbitAt: null });
  });

  describe("Matriks Isolasi /api/ortu/*", () => {
    const endpoints = [
      `/api/ortu/anak/${anakAId}/ringkasan`,
      `/api/ortu/anak/${anakAId}/nilai`,
      `/api/ortu/anak/${anakAId}/kehadiran`,
      `/api/ortu/anak/${anakAId}/prestasi`,
      `/api/ortu/anak/${anakAId}/catatan`,
    ];

    it.each(endpoints)("Hanya ORANG_TUA wali sah yang mendapat 200 pada %s", async (url) => {
      const rOk = await request(app).get(url).set("Authorization", `Bearer ${tokenOrtuA}`);
      expect(rOk.status).toBe(200);
      expect(prisma.aksesOrtuLog.create).toHaveBeenCalled();

      const rAdmin = await request(app).get(url).set("Authorization", `Bearer ${tokenAdmin}`);
      expect(rAdmin.status).toBe(403);

      const rGuru = await request(app).get(url).set("Authorization", `Bearer ${tokenGuru}`);
      expect(rGuru.status).toBe(403);

      const rKepsek = await request(app).get(url).set("Authorization", `Bearer ${tokenKepsek}`);
      expect(rKepsek.status).toBe(403);

      const rNoAuth = await request(app).get(url);
      expect(rNoAuth.status).toBe(401);
    });

    it("ORANG_TUA A ditolak 403 generik saat mengakses anak B lewat semua sub-endpoint", async () => {
      const urlsB = [
        `/api/ortu/anak/${anakBId}/ringkasan`,
        `/api/ortu/anak/${anakBId}/nilai`,
        `/api/ortu/anak/${anakBId}/kehadiran`,
        `/api/ortu/anak/${anakBId}/prestasi`,
        `/api/ortu/anak/${anakBId}/catatan`,
        `/api/ortu/anak/${anakBId}/rapor/${semesterId}/pdf`,
      ];
      for (const u of urlsB) {
        const res = await request(app).get(u).set("Authorization", `Bearer ${tokenOrtuA}`);
        expect(res.status).toBe(403);
        expect(res.body.error.message).toBe("Akses ditolak");
      }
    });
  });

  describe("Default-Deny & mustChangePassword", () => {
    const nonOrtuPaths = [
      { method: "get", path: "/api/siswa" },
      { method: "get", path: `/api/siswa/${anakAId}` },
      { method: "get", path: "/api/nilai" },
      { method: "get", path: "/api/kehadiran" },
      { method: "get", path: "/api/prestasi" },
      { method: "get", path: "/api/catatan-perkembangan" },
      { method: "get", path: "/api/monitoring/indikator" },
      { method: "get", path: "/api/laporan/nilai" },
      { method: "get", path: "/api/users" },
      { method: "get", path: "/api/guru" },
      { method: "get", path: "/api/kelas" },
      { method: "get", path: "/api/pengaturan/ambang-kehadiran" },
    ] as const;

    it.each(nonOrtuPaths)("ORANG_TUA mendapat 403 pada path non-whitelist %s", async ({ method, path }) => {
      const res = await (request(app) as any)[method](path).set("Authorization", `Bearer ${tokenOrtuA}`);
      expect(res.status).toBe(403);
    });

    it("mustChangePassword=true memblokir akses ke /api/ortu/anak dengan 403 PASSWORD_CHANGE_REQUIRED", async () => {
      const res = await request(app).get("/api/ortu/anak").set("Authorization", `Bearer ${tokenOrtuMustChange}`);
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe("PASSWORD_CHANGE_REQUIRED");
    });
  });

  describe("Visibilitas Data & Rapor Terbit", () => {
    it("Query nilai, catatan, dan prestasi memfilter data publik saja & tanpa field internal", async () => {
      await request(app).get(`/api/ortu/anak/${anakAId}/nilai`).set("Authorization", `Bearer ${tokenOrtuA}`);
      expect(prisma.nilai.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ siswaId: anakAId, isPublished: true }) })
      );

      await request(app).get(`/api/ortu/anak/${anakAId}/catatan`).set("Authorization", `Bearer ${tokenOrtuA}`);
      expect(prisma.catatanPerkembangan.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ siswaId: anakAId, visibleToParent: true }) })
      );

      await request(app).get(`/api/ortu/anak/${anakAId}/prestasi`).set("Authorization", `Bearer ${tokenOrtuA}`);
      expect(prisma.prestasi.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ siswaId: anakAId, statusVerifikasi: "DIVERIFIKASI" }) })
      );
    });

    it("Menolak unduh rapor PDF jika raporTerbitAt masih null (403)", async () => {
      (prisma.riwayatKelasSiswa.findUnique as jest.Mock).mockResolvedValueOnce({ raporTerbitAt: null });
      const res = await request(app)
        .get(`/api/ortu/anak/${anakAId}/rapor/${semesterId}/pdf`)
        .set("Authorization", `Bearer ${tokenOrtuA}`);
      expect(res.status).toBe(403);
    });

    it("Mengizinkan unduh rapor PDF jika raporTerbitAt sudah terisi (200 application/pdf)", async () => {
      (prisma.riwayatKelasSiswa.findUnique as jest.Mock).mockResolvedValueOnce({ raporTerbitAt: new Date() });
      (prisma.siswa.findUnique as jest.Mock).mockResolvedValueOnce({
        id: anakAId,
        nis: "2024001",
        nama: "Aulia Rahma",
        deletedAt: null,
        kelas: { nama: "VII-A", tahunAjaran: "2026/2027", waliKelas: { nama: "Pak Bambang", nip: "123" } },
        nilai: [],
        kehadiran: [],
        prestasi: [],
        catatanPerkembangan: [],
      });

      const res = await request(app)
        .get(`/api/ortu/anak/${anakAId}/rapor/${semesterId}/pdf`)
        .set("Authorization", `Bearer ${tokenOrtuA}`);
      expect(res.status).toBe(200);
      expect(res.headers["content-type"]).toContain("application/pdf");
    });
  });

  describe("Admin Impor CSV Orang Tua", () => {
    it("POST /api/wali-siswa/import-csv membuat akun ORANG_TUA dengan mustChangePassword=true", async () => {
      (prisma.siswa.findUnique as jest.Mock).mockResolvedValueOnce({ id: anakAId, nis: "2024001", deletedAt: null });
      (prisma.user.findUnique as jest.Mock).mockImplementation(({ where }) => {
        if (where.id === adminId) {
          return Promise.resolve({ id: adminId, role: "ADMIN", isActive: true, mustChangePassword: false });
        }
        return Promise.resolve(null);
      });
      (prisma.user.create as jest.Mock).mockResolvedValueOnce({ id: "ortu-new-1", role: "ORANG_TUA" });
      (prisma.waliSiswa.upsert as jest.Mock).mockResolvedValueOnce({ id: "ws-new" });

      const res = await request(app)
        .post("/api/wali-siswa/import-csv")
        .set("Authorization", `Bearer ${tokenAdmin}`)
        .send({ csv: "nis,nama,email,hubungan\n2024001,Ibu Aulia,ibu.aulia@simpatik.local,IBU" });

      expect(res.status).toBe(200);
      expect(res.body.data.berhasil).toHaveLength(1);
      expect(res.body.data.akunBaru).toHaveLength(1);
      expect(res.body.data.akunBaru[0].temporaryPassword.length).toBeGreaterThanOrEqual(8);
      expect(prisma.user.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ role: "ORANG_TUA", mustChangePassword: true }),
        })
      );
    });
  });
});
