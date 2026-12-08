import request from "supertest";
import jwt from "jsonwebtoken";
import { app } from "../src/app";
import { prisma } from "../src/config/prisma";
import { env } from "../src/config/env";
import { SURAH_114, JUZ_30 } from "../src/data/quranReference";
import { NotificationService, NOTIFICATION_TYPES } from "../src/services/notification.service";
import { generateRaporPdfBuffer } from "../src/services/raporPdf.service";

jest.mock("../src/config/prisma", () => {
  const mockPrisma: any = {
    user: { findUnique: jest.fn() },
    siswa: { findUnique: jest.fn() },
    waliSiswa: { findMany: jest.fn() },
    notifikasi: { findMany: jest.fn(), create: jest.fn(), updateMany: jest.fn(), findUnique: jest.fn(), update: jest.fn() },
    preferensiNotifikasi: { findMany: jest.fn(), findUnique: jest.fn(), upsert: jest.fn() },
    bobotNilai: { findMany: jest.fn() },
    semester: { findFirst: jest.fn(), findUnique: jest.fn() },
    surah: { findMany: jest.fn() },
    juzBatas: { findMany: jest.fn() },
    progresAyatHafalan: { findMany: jest.fn() },
    setoranTahfidz: { findMany: jest.fn() },
    targetTahfidz: { findFirst: jest.fn() },
    $disconnect: jest.fn(),
  };
  return { prisma: mockPrisma };
});

function extractMountPrefix(regexp: RegExp): string {
  const src = regexp.source
    .replace("^\\", "")
    .replace("\\/?(?=\\/|$)", "")
    .replace("\\/?$", "")
    .replace(/\\\//g, "/");
  return src;
}

function collectExpressRoutes(expressApp: any): { method: string; path: string }[] {
  const routes: { method: string; path: string }[] = [];
  const stack = expressApp?._router?.stack || [];
  for (const layer of stack) {
    if (layer.name === "router" && layer.handle?.stack) {
      const prefix = extractMountPrefix(layer.regexp);
      for (const subLayer of layer.handle.stack) {
        if (subLayer.route) {
          const subPath = subLayer.route.path;
          const fullPath = `${prefix}${subPath === "/" ? "" : subPath}`.replace(/:([a-zA-Z0-9_]+)/g, "11111111-1111-1111-1111-111111111111");
          const methods = Object.keys(subLayer.route.methods || {});
          for (const m of methods) {
            routes.push({ method: m.toUpperCase(), path: fullPath });
          }
        }
      }
    }
  }
  return routes;
}

describe("Fase 4 — NotificationService, Preferensi, Rapor Tahfidz, & Default-Deny Introspection", () => {
  const ortuId = "10000000-0000-0000-0000-000000000041";
  const siswaId = "20000000-0000-0000-0000-000000000041";
  const semesterId = "30000000-0000-0000-0000-000000000041";

  const tokenOrtu = jwt.sign({ userId: ortuId, role: "ORANG_TUA" }, env.JWT_SECRET, {
    algorithm: "HS256",
    expiresIn: "1h",
  });

  beforeEach(() => {
    jest.clearAllMocks();
    (prisma.user.findUnique as jest.Mock).mockResolvedValue({
      id: ortuId,
      role: "ORANG_TUA",
      isActive: true,
      mustChangePassword: false,
    });
    (prisma.surah.findMany as jest.Mock).mockResolvedValue(SURAH_114);
    (prisma.juzBatas.findMany as jest.Mock).mockResolvedValue(JUZ_30);
    (prisma.semester.findFirst as jest.Mock).mockResolvedValue(null);
    (prisma.semester.findUnique as jest.Mock).mockResolvedValue({
      id: semesterId,
      nama: "GANJIL",
      tahunAjaran: { nama: "2026/2027" },
    });
  });

  describe("NotificationService", () => {
    it("mengirim notifikasi in-app saat preferensi aktif (default)", async () => {
      (prisma.preferensiNotifikasi.findUnique as jest.Mock).mockResolvedValue(null);
      (prisma.notifikasi.create as jest.Mock).mockResolvedValue({ id: "n-1", judul: "Tes" });

      const res = await NotificationService.kirim(ortuId, "ALPA", {
        judul: "Siswa Alpa",
        isi: "Tercatat alpa hari ini",
        siswaId,
      });

      expect(res.skipped).toBe(false);
      expect(prisma.notifikasi.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            userId: ortuId,
            siswaId,
            jenis: "ALPA",
            judul: "Siswa Alpa",
          }),
        })
      );
    });

    it("menghormati opt-out PreferensiNotifikasi (aktif = false)", async () => {
      (prisma.preferensiNotifikasi.findUnique as jest.Mock).mockResolvedValue({
        userId: ortuId,
        jenis: "TAHFIDZ_SETORAN",
        aktif: false,
      });

      const res = await NotificationService.kirim(ortuId, "TAHFIDZ_SETORAN", {
        judul: "Setoran Baru",
        isi: "Detail",
        siswaId,
      });

      expect(res.skipped).toBe(true);
      expect(prisma.notifikasi.create).not.toHaveBeenCalled();
    });

    it("tidak menggagalkan pemanggil meski adapter eksternal melempar error", async () => {
      (prisma.preferensiNotifikasi.findUnique as jest.Mock).mockResolvedValue(null);
      (prisma.notifikasi.create as jest.Mock).mockResolvedValue({ id: "n-2" });

      const oldEnabled = env.NOTIF_EXTERNAL_ENABLED;
      const oldUrl = env.NOTIF_WEBHOOK_URL;
      env.NOTIF_EXTERNAL_ENABLED = true;
      env.NOTIF_WEBHOOK_URL = "https://example.invalid/webhook";

      NotificationService.setExternalAdapter({
        send: async () => {
          throw new Error("Webhook timeout");
        },
      });

      const res = await NotificationService.kirim(ortuId, "RAPOR_TERBIT", {
        judul: "Rapor Terbit",
        isi: "Rapor siap",
      });

      expect(res.skipped).toBe(false);
      expect(prisma.notifikasi.create).toHaveBeenCalledTimes(1);

      env.NOTIF_EXTERNAL_ENABLED = oldEnabled;
      env.NOTIF_WEBHOOK_URL = oldUrl;
    });
  });

  describe("Endpoint Preferensi Notifikasi", () => {
    it("GET /api/notifikasi/preferensi mengembalikan 6 jenis notifikasi dengan default aktif=true", async () => {
      (prisma.preferensiNotifikasi.findMany as jest.Mock).mockResolvedValue([
        { jenis: "ALPA", aktif: false },
      ]);

      const res = await request(app)
        .get("/api/notifikasi/preferensi")
        .set("Authorization", `Bearer ${tokenOrtu}`);

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(NOTIFICATION_TYPES.length);
      const alpa = res.body.data.find((x: any) => x.jenis === "ALPA");
      const rapor = res.body.data.find((x: any) => x.jenis === "RAPOR_TERBIT");
      expect(alpa.aktif).toBe(false);
      expect(rapor.aktif).toBe(true);
    });

    it("PUT /api/notifikasi/preferensi memvalidasi zod dan menyimpan upsert preferensi", async () => {
      (prisma.preferensiNotifikasi.upsert as jest.Mock).mockResolvedValue({
        userId: ortuId,
        jenis: "NILAI_TURUN",
        aktif: false,
      });

      const bad = await request(app)
        .put("/api/notifikasi/preferensi")
        .set("Authorization", `Bearer ${tokenOrtu}`)
        .send({ items: [{ jenis: "INVALID_TYPE", aktif: false }] });
      expect(bad.status).toBe(400);

      const good = await request(app)
        .put("/api/notifikasi/preferensi")
        .set("Authorization", `Bearer ${tokenOrtu}`)
        .send({ items: [{ jenis: "NILAI_TURUN", aktif: false }] });
      expect(good.status).toBe(200);
      expect(prisma.preferensiNotifikasi.upsert).toHaveBeenCalledTimes(1);
    });
  });

  describe("Rapor PDF dengan Bagian Tahfidz", () => {
    it("generateRaporPdfBuffer menghasilkan buffer PDF valid yang memuat ringkasan tahfidz", async () => {
      (prisma.bobotNilai.findMany as jest.Mock).mockResolvedValue([]);
      (prisma.progresAyatHafalan.findMany as jest.Mock).mockResolvedValue([
        { surahId: 1, ayat: 1, pertamaLancarAt: new Date() },
        { surahId: 1, ayat: 2, pertamaLancarAt: new Date() },
      ]);
      (prisma.setoranTahfidz.findMany as jest.Mock).mockResolvedValue([
        {
          tanggal: new Date("2026-12-08"),
          jenis: "ZIYADAH",
          surahMulaiId: 1,
          ayatMulai: 1,
          surahSelesaiId: 1,
          ayatSelesai: 2,
          jumlahAyat: 2,
          nilaiAkhir: 92,
          status: "LANCAR",
          surahMulai: { id: 1, nama: "Al-Fatihah" },
          surahSelesai: { id: 1, nama: "Al-Fatihah" },
        },
      ]);
      (prisma.targetTahfidz.findFirst as jest.Mock).mockResolvedValue(null);
      (prisma.siswa.findUnique as jest.Mock).mockResolvedValue({
        id: siswaId,
        nis: "2026001",
        nama: "Aulia Rahma",
        kelasId: "k-1",
        deletedAt: null,
        kelas: { nama: "VII-A", waliKelas: { nama: "Pak Bambang", nip: "1980" } },
        nilai: [],
        kehadiran: [],
        prestasi: [],
        catatanPerkembangan: [],
      });

      const out = await generateRaporPdfBuffer({ siswaId, semesterId, onlyPublishedNilai: true });
      expect(out).not.toBeNull();
      expect(out!.buffer.subarray(0, 4).toString()).toBe("%PDF");
    });
  });

  describe("Default-Deny ORANG_TUA Berbasis Introspeksi Router Terdaftar", () => {
    it("menolak ORANG_TUA (403) pada SEMUA rute terdaftar di luar whitelist portal orang tua", async () => {
      const allRoutes = collectExpressRoutes(app);
      expect(allRoutes.length).toBeGreaterThan(20);

      const allowedForOrtu = (path: string) =>
        path === "/api/auth/login" ||
        path === "/api/auth/logout" ||
        path === "/api/auth/me" ||
        path === "/api/auth/change-password" ||
        path.startsWith("/api/ortu") ||
        path.startsWith("/api/notifikasi");

      const forbiddenRoutes = allRoutes.filter((r) => !allowedForOrtu(r.path));
      expect(forbiddenRoutes.length).toBeGreaterThan(20);

      for (const route of forbiddenRoutes) {
        const res = await (request(app) as any)[route.method.toLowerCase()](route.path)
          .set("Authorization", `Bearer ${tokenOrtu}`);
        expect(res.status).toBe(403);
      }
    });
  });
});
