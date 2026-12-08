import { prisma } from "../config/prisma";
import { env } from "../config/env";

export type BobotConfig = {
  harian: number;
  tugas: number;
  uts: number;
  uas: number;
};

export const DEFAULT_BOBOT: BobotConfig = {
  harian: 20,
  tugas: 20,
  uts: 30,
  uas: 30,
};

export async function getActiveSemester() {
  return prisma.semester.findFirst({
    where: { isAktif: true },
    include: { tahunAjaran: true },
  });
}

export async function getPreviousSemester(semesterId: string) {
  const all = await prisma.semester.findMany({
    include: { tahunAjaran: true },
  });
  const sorted = all
    .filter((s) => s.tahunAjaran?.nama !== "0000/0000")
    .sort((a, b) => {
      const taCmp = (a.tahunAjaran?.nama || "").localeCompare(b.tahunAjaran?.nama || "");
      if (taCmp !== 0) return taCmp;
      if (a.nama === b.nama) return 0;
      return a.nama === "GANJIL" ? -1 : 1;
    });
  const idx = sorted.findIndex((s) => s.id === semesterId);
  if (idx <= 0) return null;
  return sorted[idx - 1];
}

export async function getAttendanceThreshold(): Promise<number> {
  try {
    const r = await prisma.pengaturanSistem.findUnique({ where: { kunci: "ATTENDANCE_THRESHOLD" } });
    if (r && !Number.isNaN(Number(r.nilai))) return Number(r.nilai);
  } catch {
    // Fallback ke env saat tabel pengaturan tidak di-mock di unit test
  }
  return env.ATTENDANCE_THRESHOLD;
}

export async function getNilaiDropThreshold(): Promise<number> {
  try {
    const r = await prisma.pengaturanSistem.findUnique({ where: { kunci: "NILAI_DROP_THRESHOLD" } });
    if (r && !Number.isNaN(Number(r.nilai))) return Number(r.nilai);
  } catch {
    // Fallback ke env
  }
  return env.NILAI_DROP_THRESHOLD;
}

export async function getBobotMap(): Promise<{ global: BobotConfig; byMapel: Map<string, BobotConfig> }> {
  const byMapel = new Map<string, BobotConfig>();
  let globalCfg: BobotConfig = { ...DEFAULT_BOBOT };
  try {
    const rows = await prisma.bobotNilai.findMany();
    for (const row of rows) {
      const cfg: BobotConfig = {
        harian: Number(row.harian),
        tugas: Number(row.tugas),
        uts: Number(row.uts),
        uas: Number(row.uas),
      };
      if (row.mataPelajaranId === null) {
        globalCfg = cfg;
      } else {
        byMapel.set(row.mataPelajaranId, cfg);
      }
    }
  } catch {
    // Fallback ke default global 20/20/30/30
  }
  return { global: globalCfg, byMapel };
}

/**
 * Menghitung rata-rata tertimbang berdasarkan komponen nilai (HARIAN, TUGAS, UTS, UAS).
 * Jika hanya sebagian jenis nilai terisi, total bobot dinormalisasi terhadap komponen yang tersedia.
 */
export function computeWeightedAverage(
  items: { jenis: string; nilai: number | string | { toString(): string } }[],
  bobot: BobotConfig = DEFAULT_BOBOT
): number {
  if (!items.length) return 0;
  const buckets: Record<"HARIAN" | "TUGAS" | "UTS" | "UAS", number[]> = {
    HARIAN: [],
    TUGAS: [],
    UTS: [],
    UAS: [],
  };

  for (const it of items) {
    const val = Number(it.nilai);
    if (Number.isNaN(val)) continue;
    if (it.jenis === "HARIAN" || it.jenis === "TUGAS" || it.jenis === "UTS" || it.jenis === "UAS") {
      buckets[it.jenis].push(val);
    }
  }

  const weights: Record<"HARIAN" | "TUGAS" | "UTS" | "UAS", number> = {
    HARIAN: bobot.harian,
    TUGAS: bobot.tugas,
    UTS: bobot.uts,
    UAS: bobot.uas,
  };

  let weightedSum = 0;
  let weightTotal = 0;
  (Object.keys(buckets) as Array<"HARIAN" | "TUGAS" | "UTS" | "UAS">).forEach((key) => {
    const arr = buckets[key];
    if (!arr.length) return;
    const avgJenis = arr.reduce((a, b) => a + b, 0) / arr.length;
    const w = weights[key];
    weightedSum += avgJenis * w;
    weightTotal += w;
  });

  if (weightTotal === 0) {
    const vals = items.map((i) => Number(i.nilai)).filter((v) => !Number.isNaN(v));
    if (!vals.length) return 0;
    return Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 100) / 100;
  }

  return Math.round((weightedSum / weightTotal) * 100) / 100;
}

export function formatSemesterPeriode(sem: { nama: string; tahunAjaran?: { nama: string } | null }): string {
  const ta = sem.tahunAjaran?.nama || "";
  const startYear = ta.split("/")[0] || new Date().getFullYear();
  return `${startYear}-${sem.nama}`;
}
