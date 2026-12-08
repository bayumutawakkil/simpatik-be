import { prisma } from "../config/prisma";
import { env } from "../config/env";

export const NOTIFICATION_TYPES = [
  "ALPA",
  "KEHADIRAN_RENDAH",
  "NILAI_TURUN",
  "TAHFIDZ_SETORAN",
  "PRESTASI_TERVERIFIKASI",
  "RAPOR_TERBIT",
] as const;

export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export type NotificationPayload = {
  judul: string;
  isi: string;
  siswaId?: string | null;
};

export interface ExternalNotificationAdapter {
  send(targetUserId: string, jenis: string, payload: NotificationPayload): Promise<void>;
}

const webhookAdapter: ExternalNotificationAdapter = {
  async send(targetUserId, jenis, payload) {
    if (!env.NOTIF_EXTERNAL_ENABLED || !env.NOTIF_WEBHOOK_URL) {
      return;
    }
    const maxAttempts = 2;
    let lastError: unknown;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const res = await fetch(env.NOTIF_WEBHOOK_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ userId: targetUserId, jenis, ...payload }),
        });
        if (res.ok) return;
        lastError = new Error(`HTTP ${res.status}`);
      } catch (err) {
        lastError = err;
      }
    }
    console.warn("[NotificationService] Gagal mengirim kanal eksternal:", lastError);
  },
};

class NotificationServiceImpl {
  private externalAdapter: ExternalNotificationAdapter;

  constructor(adapter: ExternalNotificationAdapter = webhookAdapter) {
    this.externalAdapter = adapter;
  }

  setExternalAdapter(adapter: ExternalNotificationAdapter) {
    this.externalAdapter = adapter;
  }

  async isEnabledForUser(userId: string, jenis: string): Promise<boolean> {
    if (!prisma.preferensiNotifikasi?.findUnique) return true;
    const pref = await prisma.preferensiNotifikasi
      .findUnique({ where: { userId_jenis: { userId, jenis } } })
      .catch(() => null);
    return pref ? Boolean(pref.aktif) : true;
  }

  async kirim(userId: string, jenis: NotificationType | string, payload: NotificationPayload) {
    try {
      const enabled = await this.isEnabledForUser(userId, jenis);
      if (!enabled) {
        return { skipped: true };
      }

      const saved = prisma.notifikasi?.create
        ? await prisma.notifikasi.create({
            data: {
              userId,
              siswaId: payload.siswaId ?? null,
              jenis: jenis.slice(0, 30),
              judul: payload.judul.slice(0, 150),
              isi: payload.isi,
            },
          })
        : null;

      if (env.NOTIF_EXTERNAL_ENABLED && env.NOTIF_WEBHOOK_URL) {
        await this.externalAdapter.send(userId, jenis, payload).catch((err) => {
          console.warn("[NotificationService] Error adapter eksternal:", err);
        });
      }

      return { skipped: false, notifikasi: saved };
    } catch (err) {
      console.error("[NotificationService] Gagal mengirim notifikasi:", err);
      return { skipped: false, error: err };
    }
  }

  async notifyParentsOfSiswa(siswaId: string, jenis: NotificationType | string, payload: Omit<NotificationPayload, "siswaId">) {
    try {
      if (!prisma.waliSiswa?.findMany) return [];
      const waliList = await prisma.waliSiswa
        .findMany({ where: { siswaId }, select: { userId: true } })
        .catch(() => []);
      if (!waliList.length) return [];

      return await Promise.allSettled(
        waliList.map((w) => this.kirim(w.userId, jenis, { ...payload, siswaId }))
      );
    } catch (err) {
      console.error("[NotificationService] Gagal notifyParentsOfSiswa:", err);
      return [];
    }
  }
}

export const NotificationService = new NotificationServiceImpl();
