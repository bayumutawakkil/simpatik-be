import request from "supertest";
import jwt from "jsonwebtoken";
import { app } from "../src/app";
import { prisma } from "../src/config/prisma";
import { env } from "../src/config/env";
import { LocalStorageDriver } from "../src/services/storage.service";
import fs from "fs";
import path from "path";

// Mock prisma modular untuk pengujian isolasi guru dan mitigasi N+1
jest.mock("../src/config/prisma", () => {
  const mockPrisma: any = {
    user: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    guru: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
      count: jest.fn(),
    },
    siswa: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      count: jest.fn(),
    },
    kelas: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      count: jest.fn(),
    },
    penugasanGuru: {
      findMany: jest.fn(),
      findFirst: jest.fn(),
    },
    nilai: {
      findMany: jest.fn(),
      groupBy: jest.fn(),
      create: jest.fn(),
    },
    kehadiran: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      groupBy: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    prestasi: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      count: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    buktiPrestasi: {
      findUnique: jest.fn(),
      delete: jest.fn(),
    },
    catatanPerkembangan: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    mataPelajaran: {
      findMany: jest.fn(),
    },
    $disconnect: jest.fn(),
  };
  mockPrisma.$transaction = jest.fn(async (cb: any) => cb(mockPrisma));
  return { prisma: mockPrisma };
});

describe("Fase 0 — Fondasi & Isolasi Otorisasi Guru", () => {
  const adminUserId = "admin-user-id";
  const kepsekUserId = "kepsek-user-id";
  const guruAUserId = "guru-a-user-id";
  const guruBUserId = "guru-b-user-id";
  const guruAId = "guru-a-id";
  const guruBId = "guru-b-id";

  const kelasAId = "kelas-a-id";
  const kelasBId = "kelas-b-id";

  const siswaAId = "siswa-a-id";
  const siswaBId = "siswa-b-id";

  const tokenAdmin = jwt.sign({ userId: adminUserId, role: "ADMIN" }, env.JWT_SECRET, { algorithm: "HS256", expiresIn: "1h" });
  const tokenKepsek = jwt.sign({ userId: kepsekUserId, role: "KEPSEK" }, env.JWT_SECRET, { algorithm: "HS256", expiresIn: "1h" });
  const tokenGuruA = jwt.sign({ userId: guruAUserId, role: "GURU" }, env.JWT_SECRET, { algorithm: "HS256", expiresIn: "1h" });
  const tokenGuruB = jwt.sign({ userId: guruBUserId, role: "GURU" }, env.JWT_SECRET, { algorithm: "HS256", expiresIn: "1h" });

  beforeEach(() => {
    jest.clearAllMocks();

    // Default mock user
    (prisma.user.findUnique as jest.Mock).mockImplementation(({ where }) => {
      if (where.id === adminUserId) return Promise.resolve({ id: adminUserId, role: "ADMIN", isActive: true });
      if (where.id === kepsekUserId) return Promise.resolve({ id: kepsekUserId, role: "KEPSEK", isActive: true });
      if (where.id === guruAUserId) return Promise.resolve({ id: guruAUserId, role: "GURU", isActive: true });
      if (where.id === guruBUserId) return Promise.resolve({ id: guruBUserId, role: "GURU", isActive: true });
      return Promise.resolve(null);
    });

    // Default mock guru
    (prisma.guru.findUnique as jest.Mock).mockImplementation(({ where, select }) => {
      const isGuruA = where.userId === guruAUserId || where.id === guruAId;
      const isGuruB = where.userId === guruBUserId || where.id === guruBId;
      const someWaliId = where.kelasWali?.some?.id;
      if (isGuruA) {
        if (someWaliId && someWaliId !== kelasAId) return Promise.resolve(null);
        const waliFilter = select?.kelasWali?.where?.id;
        const kelasWali = waliFilter && waliFilter !== kelasAId ? [] : [{ id: kelasAId }];
        return Promise.resolve({ id: guruAId, userId: guruAUserId, kelasWali });
      }
      if (isGuruB) {
        if (someWaliId && someWaliId !== kelasBId) return Promise.resolve(null);
        const waliFilter = select?.kelasWali?.where?.id;
        const kelasWali = waliFilter && waliFilter !== kelasBId ? [] : [{ id: kelasBId }];
        return Promise.resolve({ id: guruBId, userId: guruBUserId, kelasWali });
      }
      return Promise.resolve(null);
    });

    // Default penugasan: Guru A mengajar kelas A, Guru B mengajar kelas B
    (prisma.penugasanGuru.findMany as jest.Mock).mockImplementation(({ where }) => {
      if (where.guruId === guruAId) return Promise.resolve([{ kelasId: kelasAId }]);
      if (where.guruId === guruBId) return Promise.resolve([{ kelasId: kelasBId }]);
      return Promise.resolve([]);
    });

    (prisma.penugasanGuru.findFirst as jest.Mock).mockImplementation(({ where }) => {
      if (where.guruId === guruAId) {
        const matchesKelasA = where.OR?.some((o: any) => o.kelasId === kelasAId);
        if (matchesKelasA) return Promise.resolve({ id: "pen-a", guruId: guruAId, kelasId: kelasAId });
      }
      if (where.guruId === guruBId) {
        const matchesKelasB = where.OR?.some((o: any) => o.kelasId === kelasBId);
        if (matchesKelasB) return Promise.resolve({ id: "pen-b", guruId: guruBId, kelasId: kelasBId });
      }
      return Promise.resolve(null);
    });

    // Default siswa
    (prisma.siswa.findUnique as jest.Mock).mockImplementation(({ where }) => {
      if (where.id === siswaAId) return Promise.resolve({ id: siswaAId, nama: "Siswa A", kelasId: kelasAId, deletedAt: null });
      if (where.id === siswaBId) return Promise.resolve({ id: siswaBId, nama: "Siswa B", kelasId: kelasBId, deletedAt: null });
      return Promise.resolve(null);
    });

    (prisma.kelas.findMany as jest.Mock).mockImplementation(({ where }) => {
      if (where.waliKelasId === guruAId) return Promise.resolve([{ id: kelasAId }]);
      if (where.waliKelasId === guruBId) return Promise.resolve([{ id: kelasBId }]);
      return Promise.resolve([]);
    });
  });

  describe("0.2 Isolasi Akses Siswa: Guru A vs Guru B", () => {
    it("Guru A dilarang mengakses detail Siswa B milik Guru B (403)", async () => {
      const res = await request(app)
        .get(`/api/siswa/${siswaBId}`)
        .set("Authorization", `Bearer ${tokenGuruA}`);

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
    });

    it("Guru A diizinkan mengakses detail Siswa A (200)", async () => {
      const res = await request(app)
        .get(`/api/siswa/${siswaAId}`)
        .set("Authorization", `Bearer ${tokenGuruA}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.id).toBe(siswaAId);
    });

    it("Guru A dilarang membaca nilai Siswa B via /api/nilai?siswaId= (403)", async () => {
      const res = await request(app)
        .get(`/api/nilai?siswaId=${siswaBId}`)
        .set("Authorization", `Bearer ${tokenGuruA}`);

      expect(res.status).toBe(403);
    });

    it("Guru A dilarang membaca nilai rata-rata Siswa B (403)", async () => {
      const res = await request(app)
        .get(`/api/nilai/rata-rata?siswaId=${siswaBId}`)
        .set("Authorization", `Bearer ${tokenGuruA}`);

      expect(res.status).toBe(403);
    });

    it("Guru A dilarang membaca perkembangan nilai Siswa B (403)", async () => {
      const res = await request(app)
        .get(`/api/nilai/perkembangan?siswaId=${siswaBId}&mataPelajaranId=m1`)
        .set("Authorization", `Bearer ${tokenGuruA}`);

      expect(res.status).toBe(403);
    });

    it("Guru A dilarang membaca kehadiran Siswa B via /api/kehadiran?siswaId= (403)", async () => {
      const res = await request(app)
        .get(`/api/kehadiran?siswaId=${siswaBId}`)
        .set("Authorization", `Bearer ${tokenGuruA}`);

      expect(res.status).toBe(403);
    });

    it("Guru A dilarang membaca persentase kehadiran Siswa B (403)", async () => {
      const res = await request(app)
        .get(`/api/kehadiran/persentase?siswaId=${siswaBId}`)
        .set("Authorization", `Bearer ${tokenGuruA}`);

      expect(res.status).toBe(403);
    });

    it("Guru A dilarang membaca riwayat kehadiran Siswa B (403)", async () => {
      const res = await request(app)
        .get(`/api/kehadiran/riwayat?siswaId=${siswaBId}`)
        .set("Authorization", `Bearer ${tokenGuruA}`);

      expect(res.status).toBe(403);
    });

    it("Guru A dilarang membaca prestasi Siswa B via /api/prestasi?siswaId= (403)", async () => {
      const res = await request(app)
        .get(`/api/prestasi?siswaId=${siswaBId}`)
        .set("Authorization", `Bearer ${tokenGuruA}`);

      expect(res.status).toBe(403);
    });

    it("Guru A dilarang membaca catatan perkembangan Siswa B via /api/catatan-perkembangan?siswaId= (403)", async () => {
      const res = await request(app)
        .get(`/api/catatan-perkembangan?siswaId=${siswaBId}`)
        .set("Authorization", `Bearer ${tokenGuruA}`);

      expect(res.status).toBe(403);
    });

    it("Guru A dilarang mengakses monitoring Siswa B (403)", async () => {
      const res = await request(app)
        .get(`/api/monitoring/siswa/${siswaBId}`)
        .set("Authorization", `Bearer ${tokenGuruA}`);

      expect(res.status).toBe(403);
    });

    it("Guru A dilarang mengakses tren monitoring Siswa B (403)", async () => {
      const res = await request(app)
        .get(`/api/monitoring/tren?siswaId=${siswaBId}`)
        .set("Authorization", `Bearer ${tokenGuruA}`);

      expect(res.status).toBe(403);
    });

    it("Guru A dilarang mengakses rapor PDF Siswa B (403)", async () => {
      const res = await request(app)
        .get(`/api/laporan/pdf/rapor/${siswaBId}`)
        .set("Authorization", `Bearer ${tokenGuruA}`);

      expect(res.status).toBe(403);
    });

    it("Guru A dilarang mengakses data siswa kelas B lewat /api/kelas/:id/siswa (403)", async () => {
      const res = await request(app)
        .get(`/api/kelas/${kelasBId}/siswa`)
        .set("Authorization", `Bearer ${tokenGuruA}`);

      expect(res.status).toBe(403);
    });
  });

  describe("0.3 CORS & Keamanan Konfigurasi", () => {
    it("Menolak permintaan dengan origin asing yang tidak terdaftar", async () => {
      const res = await request(app)
        .get("/api/siswa")
        .set("Origin", "http://malicious-website.com");

      // CORS handler melempar error dan ditangkap middleware menjadi status 403
      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe("CORS_ERROR");
    });
  });

  describe("0.4 Performa Monitoring Tanpa Loop N+1", () => {
    it("Endpoint /api/monitoring/indikator menggunakan groupBy agregat tanpa loop query per siswa", async () => {
      (prisma.siswa.findMany as jest.Mock).mockResolvedValue([
        { id: siswaAId, nama: "Siswa A" },
      ]);
      (prisma.nilai.groupBy as jest.Mock).mockResolvedValue([
        { siswaId: siswaAId, _avg: { nilai: 85 } },
      ]);
      (prisma.kehadiran.groupBy as jest.Mock).mockImplementation(({ where }) => {
        if (where?.status === "HADIR") {
          return Promise.resolve([{ siswaId: siswaAId, _count: { id: 18 } }]);
        }
        return Promise.resolve([{ siswaId: siswaAId, _count: { id: 20 } }]);
      });

      const res = await request(app)
        .get("/api/monitoring/indikator")
        .set("Authorization", `Bearer ${tokenGuruA}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0]).toMatchObject({
        siswaId: siswaAId,
        nama: "Siswa A",
        rataRata: 85,
        kehadiran: 90,
        status: "BAIK",
      });
      // Pastikan groupBy dipanggil, BUKAN findMany berulang kali
      expect(prisma.nilai.groupBy).toHaveBeenCalledTimes(1);
      expect(prisma.kehadiran.groupBy).toHaveBeenCalledTimes(2);
    });

    it("Endpoint /api/dashboard/statistik menggunakan groupBy agregat", async () => {
      (prisma.siswa.findMany as jest.Mock).mockResolvedValue([
        { id: siswaAId, nama: "Siswa A" },
      ]);
      (prisma.nilai.groupBy as jest.Mock).mockResolvedValue([
        { siswaId: siswaAId, _avg: { nilai: 80 } },
      ]);

      const res = await request(app)
        .get("/api/dashboard/statistik")
        .set("Authorization", `Bearer ${tokenGuruA}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.labels).toEqual(["Siswa A"]);
      expect(res.body.data.nilai).toEqual([80]);
      expect(prisma.nilai.groupBy).toHaveBeenCalledTimes(1);
    });
  });

  describe("0.5 Abstraksi StorageService", () => {
    const testUploadDir = path.join(__dirname, "temp_test_uploads");
    let storageService: LocalStorageDriver;

    beforeAll(() => {
      storageService = new LocalStorageDriver(testUploadDir);
    });

    afterAll(async () => {
      if (fs.existsSync(testUploadDir)) {
        await fs.promises.rm(testUploadDir, { recursive: true, force: true });
      }
    });

    it("Menyimpan, mengambil, dan menghapus berkas melalui driver lokal", async () => {
      const buffer = Buffer.from("Konten berkas uji prestasi");
      const saved = await storageService.save({
        originalname: "sertifikat.pdf",
        mimetype: "application/pdf",
        buffer,
      });

      expect(saved.filename).toBeDefined();
      expect(saved.storagePath).toBeDefined();

      const retrieved = await storageService.get(saved.storagePath);
      expect(retrieved.localPath).toBeDefined();
      const readContent = await fs.promises.readFile(retrieved.localPath!);
      expect(readContent.toString()).toBe("Konten berkas uji prestasi");

      await storageService.delete(saved.storagePath);
      await expect(storageService.get(saved.storagePath)).rejects.toThrow();
    });

    it("Mencegah path traversal saat mengambil berkas", async () => {
      await expect(storageService.get("../../../etc/passwd")).rejects.toThrow();
      await expect(storageService.get("..\\..\\windows\\win.ini")).rejects.toThrow();
    });
  });

  describe("0.1–0.2 Penutupan Celah Auth, Kebocoran Data, IDOR Tulis, & Whitelist KEPSEK", () => {
    it("GET /api/guru/:id tidak membocorkan passwordHash user", async () => {
      (prisma.guru.findUnique as jest.Mock).mockResolvedValueOnce({
        id: guruAId,
        nama: "Guru A",
        nip: "123",
        deletedAt: null,
        penugasan: [],
        user: { id: guruAUserId, name: "Guru A", email: "gurua@simpatik.test", role: "GURU", isActive: true },
      });

      const res = await request(app)
        .get(`/api/guru/${guruAId}`)
        .set("Authorization", `Bearer ${tokenAdmin}`);

      expect(res.status).toBe(200);
      expect(res.body.data.user.passwordHash).toBeUndefined();
      expect(prisma.guru.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({
          include: expect.objectContaining({
            user: expect.objectContaining({ select: expect.not.objectContaining({ passwordHash: true }) }),
          }),
        })
      );
    });

    it("Menolak password lemah pada POST /api/users, reset-password, dan POST /api/guru", async () => {
      const r1 = await request(app)
        .post("/api/users")
        .set("Authorization", `Bearer ${tokenAdmin}`)
        .send({ name: "User Baru", email: "baru@simpatik.test", password: "password123", role: "GURU" });
      expect(r1.status).toBe(400);

      const r2 = await request(app)
        .post(`/api/users/${guruAUserId}/reset-password`)
        .set("Authorization", `Bearer ${tokenAdmin}`)
        .send({});
      expect(r2.status).toBe(400);

      const r3 = await request(app)
        .post("/api/guru")
        .set("Authorization", `Bearer ${tokenAdmin}`)
        .send({ nip: "199001", nama: "Guru Baru", email: "gurubaru@simpatik.test", password: "123" });
      expect(r3.status).toBe(400);
    });

    it("Guru A ditolak mengakses detail kelas B via GET /api/kelas/:id (403)", async () => {
      const res = await request(app)
        .get(`/api/kelas/${kelasBId}`)
        .set("Authorization", `Bearer ${tokenGuruA}`);
      expect(res.status).toBe(403);
    });

    it("GET /api/dashboard/guru menghitung kelas wali via guruClassScope", async () => {
      (prisma.penugasanGuru.findMany as jest.Mock).mockResolvedValueOnce([]);
      (prisma.kelas.findMany as jest.Mock).mockResolvedValueOnce([{ id: kelasAId }]);
      (prisma.penugasanGuru.findMany as jest.Mock).mockResolvedValueOnce([{ mataPelajaranId: "m1" }]);
      (prisma.siswa.count as jest.Mock).mockResolvedValueOnce(15);

      const res = await request(app)
        .get("/api/dashboard/guru")
        .set("Authorization", `Bearer ${tokenGuruA}`);

      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ kelasDiampu: 1, mapel: 1, siswa: 15 });
    });

    it("IDOR Tulis Guru: ditolak 403 saat menulis kehadiran, prestasi, dan catatan untuk siswa kelas lain", async () => {
      const rBatch = await request(app)
        .post("/api/kehadiran/batch")
        .set("Authorization", `Bearer ${tokenGuruA}`)
        .send({
          items: [{ siswaId: siswaBId, mataPelajaranId: "m1", tanggal: "2026-12-08", status: "HADIR" }],
        });
      expect(rBatch.status).toBe(403);

      (prisma.kehadiran.findUnique as jest.Mock).mockResolvedValueOnce({
        id: "k-1",
        siswaId: siswaBId,
        guruId: guruBId,
      });
      const rPutKehadiran = await request(app)
        .put("/api/kehadiran/k-1")
        .set("Authorization", `Bearer ${tokenGuruA}`)
        .send({ status: "SAKIT" });
      expect(rPutKehadiran.status).toBe(403);

      const rPostPrestasi = await request(app)
        .post("/api/prestasi")
        .set("Authorization", `Bearer ${tokenGuruA}`)
        .send({
          siswaId: siswaBId,
          judul: "Lomba",
          bidang: "SAINS",
          tingkat: "KABUPATEN",
          tanggalPerolehan: "2026-12-08",
        });
      expect(rPostPrestasi.status).toBe(403);

      (prisma.buktiPrestasi.findUnique as jest.Mock).mockResolvedValueOnce({
        id: "b-1",
        prestasiId: "p-lain",
        storagePath: "a.pdf",
        prestasi: { siswaId: siswaAId },
      });
      const rCrossBukti = await request(app)
        .get("/api/prestasi/p-1/bukti/b-1")
        .set("Authorization", `Bearer ${tokenGuruA}`);
      expect(rCrossBukti.status).toBe(404);

      const rPostCatatan = await request(app)
        .post("/api/catatan-perkembangan")
        .set("Authorization", `Bearer ${tokenGuruA}`)
        .send({ siswaId: siswaBId, aspek: "AKADEMIK", isi: "Catatan", tanggal: "2026-12-08" });
      expect(rPostCatatan.status).toBe(403);

      (prisma.catatanPerkembangan.findUnique as jest.Mock).mockResolvedValueOnce({
        id: "c-1",
        siswaId: siswaBId,
        guruId: guruBId,
      });
      const rDelCatatan = await request(app)
        .delete("/api/catatan-perkembangan/c-1")
        .set("Authorization", `Bearer ${tokenGuruA}`);
      expect(rDelCatatan.status).toBe(403);
    });

    it("KEPSEK diizinkan GET dashboard/monitoring/kelas/mapel dan ditolak menulis (403)", async () => {
      (prisma.siswa.count as jest.Mock).mockResolvedValue(10);
      (prisma.guru.count as jest.Mock).mockResolvedValue(5);
      (prisma.kelas.count as jest.Mock).mockResolvedValue(3);
      (prisma.prestasi.count as jest.Mock).mockResolvedValue(2);

      const rDash = await request(app)
        .get("/api/dashboard/admin")
        .set("Authorization", `Bearer ${tokenKepsek}`);
      expect(rDash.status).toBe(200);

      (prisma.siswa.findMany as jest.Mock).mockResolvedValue([]);
      const rMon = await request(app)
        .get("/api/monitoring/indikator")
        .set("Authorization", `Bearer ${tokenKepsek}`);
      expect(rMon.status).toBe(200);

      (prisma.kelas.findMany as jest.Mock).mockResolvedValue([]);
      const rKelas = await request(app)
        .get("/api/kelas")
        .set("Authorization", `Bearer ${tokenKepsek}`);
      expect(rKelas.status).toBe(200);

      const rLogout = await request(app)
        .post("/api/auth/logout")
        .set("Authorization", `Bearer ${tokenKepsek}`);
      expect(rLogout.status).toBe(200);

      const rWrite = await request(app)
        .post("/api/siswa")
        .set("Authorization", `Bearer ${tokenKepsek}`)
        .send({ nis: "999", nama: "Test" });
      expect(rWrite.status).toBe(403);
    });
  });
});
