import { z } from "zod";
import { createRouter, ok, fail, sendError } from "../lib/response";
import { prisma } from "../config/prisma";
import { authMiddleware } from "../middleware/auth";
import { NOTIFICATION_TYPES } from "../services/notification.service";

export const notifikasiRouter = createRouter();

const prefLabels: Record<string, string> = {
  ALPA: "Ketidakhadiran (Alpa)",
  KEHADIRAN_RENDAH: "Peringatan Kehadiran Rendah",
  NILAI_TURUN: "Penurunan Nilai Akademik",
  TAHFIDZ_SETORAN: "Setoran Tahfidz Baru",
  PRESTASI_TERVERIFIKASI: "Prestasi Terverifikasi",
  RAPOR_TERBIT: "Rapor Semester Terbit",
};

const updatePrefSchema = z.object({
  items: z
    .array(
      z.object({
        jenis: z.enum(NOTIFICATION_TYPES),
        aktif: z.boolean(),
      })
    )
    .min(1, "Minimal satu preferensi harus dikirim"),
});

notifikasiRouter.get("/", authMiddleware, async (req: any, res) => {
  const list = await prisma.notifikasi.findMany({
    where: { userId: req.user.id },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  const unreadCount = list.filter((n) => !n.dibacaAt).length;
  ok(res, { items: list, unreadCount });
});

notifikasiRouter.get("/preferensi", authMiddleware, async (req: any, res) => {
  const rows = prisma.preferensiNotifikasi?.findMany
    ? await prisma.preferensiNotifikasi.findMany({ where: { userId: req.user.id } }).catch(() => [])
    : [];
  const map = new Map(rows.map((r) => [r.jenis, r.aktif]));
  const items = NOTIFICATION_TYPES.map((jenis) => ({
    jenis,
    label: prefLabels[jenis] || jenis,
    aktif: map.has(jenis) ? Boolean(map.get(jenis)) : true,
  }));
  ok(res, items);
});

notifikasiRouter.put("/preferensi", authMiddleware, async (req: any, res) => {
  const parsed = updatePrefSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return fail(res, 400, "VALIDATION_ERROR", parsed.error.issues[0]?.message || "Data preferensi tidak valid");
  }

  try {
    const results = await Promise.all(
      parsed.data.items.map((item) =>
        prisma.preferensiNotifikasi.upsert({
          where: { userId_jenis: { userId: req.user.id, jenis: item.jenis } },
          create: { userId: req.user.id, jenis: item.jenis, aktif: item.aktif },
          update: { aktif: item.aktif },
        })
      )
    );
    ok(res, results, "Preferensi notifikasi disimpan");
  } catch (err) {
    sendError(res, err);
  }
});

notifikasiRouter.patch("/baca-semua", authMiddleware, async (req: any, res) => {
  try {
    const resUpdate = await prisma.notifikasi.updateMany({
      where: { userId: req.user.id, dibacaAt: null },
      data: { dibacaAt: new Date() },
    });
    ok(res, { updatedCount: resUpdate.count });
  } catch (err) {
    sendError(res, err);
  }
});

notifikasiRouter.patch("/:id/dibaca", authMiddleware, async (req: any, res) => {
  const id = String(req.params.id);
  const existing = await prisma.notifikasi.findUnique({ where: { id } });
  if (!existing) return fail(res, 404, "NOT_FOUND", "Notifikasi tidak ditemukan");
  if (existing.userId !== req.user.id) return fail(res, 403, "FORBIDDEN", "Akses ditolak");

  try {
    const updated = await prisma.notifikasi.update({
      where: { id },
      data: { dibacaAt: existing.dibacaAt || new Date() },
    });
    ok(res, updated);
  } catch (err) {
    sendError(res, err);
  }
});
