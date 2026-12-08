import { prisma } from "../config/prisma";
import { SURAH_114, JUZ_30, type SurahRef, type JuzBatasRef } from "../data/quranReference";
import { AppError } from "../utils/prismaError";
import { getActiveSemester } from "./academic.service";

export type TahfidzWeights = {
  tajwid: number;
  makhraj: number;
  kelancaran: number;
};

export const DEFAULT_TAHFIDZ_WEIGHTS: TahfidzWeights = {
  tajwid: 30,
  makhraj: 30,
  kelancaran: 40,
};

export type AyatItem = { surahId: number; ayat: number };

export function expandAyatRange(
  surahList: SurahRef[],
  surahMulaiId: number,
  ayatMulai: number,
  surahSelesaiId: number,
  ayatSelesai: number
): AyatItem[] {
  const surahMap = new Map(surahList.map((s) => [s.id, s]));
  const sMulai = surahMap.get(surahMulaiId);
  const sSelesai = surahMap.get(surahSelesaiId);

  if (!sMulai || !sSelesai) {
    throw new AppError(400, "VALIDATION_ERROR", "Surah tidak ditemukan (harus 1–114)");
  }
  if (ayatMulai < 1 || ayatMulai > sMulai.jumlahAyat) {
    throw new AppError(400, "VALIDATION_ERROR", `Ayat mulai melebihi jumlah ayat ${sMulai.nama} (${sMulai.jumlahAyat})`);
  }
  if (ayatSelesai < 1 || ayatSelesai > sSelesai.jumlahAyat) {
    throw new AppError(400, "VALIDATION_ERROR", `Ayat selesai melebihi jumlah ayat ${sSelesai.nama} (${sSelesai.jumlahAyat})`);
  }
  if (surahSelesaiId < surahMulaiId || (surahSelesaiId === surahMulaiId && ayatSelesai < ayatMulai)) {
    throw new AppError(400, "VALIDATION_ERROR", "Rentang akhir setoran tidak boleh lebih awal dari rentang mulai");
  }

  const result: AyatItem[] = [];
  for (let sId = surahMulaiId; sId <= surahSelesaiId; sId++) {
    const surah = surahMap.get(sId);
    if (!surah) continue;
    const startAyat = sId === surahMulaiId ? ayatMulai : 1;
    const endAyat = sId === surahSelesaiId ? ayatSelesai : surah.jumlahAyat;
    for (let a = startAyat; a <= endAyat; a++) {
      result.push({ surahId: sId, ayat: a });
    }
  }
  return result;
}

export async function getTahfidzWeights(): Promise<TahfidzWeights> {
  try {
    const rows = await prisma.pengaturanSistem.findMany({
      where: {
        kunci: { in: ["TAHFIDZ_BOBOT_TAJWID", "TAHFIDZ_BOBOT_MAKHRAJ", "TAHFIDZ_BOBOT_KELANCARAN"] },
      },
    });
    const map = new Map(rows.map((r) => [r.kunci, Number(r.nilai)]));
    const tajwid = map.get("TAHFIDZ_BOBOT_TAJWID");
    const makhraj = map.get("TAHFIDZ_BOBOT_MAKHRAJ");
    const kelancaran = map.get("TAHFIDZ_BOBOT_KELANCARAN");
    if (
      tajwid !== undefined &&
      makhraj !== undefined &&
      kelancaran !== undefined &&
      !Number.isNaN(tajwid) &&
      !Number.isNaN(makhraj) &&
      !Number.isNaN(kelancaran) &&
      tajwid + makhraj + kelancaran === 100
    ) {
      return { tajwid, makhraj, kelancaran };
    }
  } catch {
    // Fallback ke default 30/30/40
  }
  return DEFAULT_TAHFIDZ_WEIGHTS;
}

export function computeTahfidzNilaiAkhir(
  tajwid: number,
  makhraj: number,
  kelancaran: number,
  weights: TahfidzWeights = DEFAULT_TAHFIDZ_WEIGHTS
): number {
  const totalWeight = weights.tajwid + weights.makhraj + weights.kelancaran || 100;
  const val = (tajwid * weights.tajwid + makhraj * weights.makhraj + kelancaran * weights.kelancaran) / totalWeight;
  return Math.round(val * 100) / 100;
}

export function getJuzForAyat(surahId: number, ayat: number, juzBatas: JuzBatasRef[] = JUZ_30): number {
  const sorted = [...juzBatas].sort((a, b) => a.juz - b.juz);
  let matched = 1;
  for (const jb of sorted) {
    if (surahId > jb.surahId || (surahId === jb.surahId && ayat >= jb.ayat)) {
      matched = jb.juz;
    } else {
      break;
    }
  }
  return matched;
}

export function computeProgressStats(
  progresRows: { surahId: number; ayat: number; pertamaLancarAt: Date; terakhirDimurajaahAt?: Date | null }[],
  surahList: SurahRef[] = SURAH_114,
  juzBatas: JuzBatasRef[] = JUZ_30,
  setoranDates: Date[] = []
) {
  const totalAyatQuran = surahList.reduce((sum, s) => sum + s.jumlahAyat, 0);
  const totalAyat = progresRows.length;
  const persentaseTotal = totalAyatQuran ? Math.round((totalAyat / totalAyatQuran) * 10000) / 100 : 0;

  // Hitung per surah
  const countBySurah = new Map<number, number>();
  const countByJuz = new Map<number, number>();

  for (const row of progresRows) {
    countBySurah.set(row.surahId, (countBySurah.get(row.surahId) || 0) + 1);
    const j = getJuzForAyat(row.surahId, row.ayat, juzBatas);
    countByJuz.set(j, (countByJuz.get(j) || 0) + 1);
  }

  const perSurah = surahList.map((s) => {
    const hafal = countBySurah.get(s.id) || 0;
    const persentase = s.jumlahAyat ? Math.round((hafal / s.jumlahAyat) * 10000) / 100 : 0;
    return {
      surahId: s.id,
      nama: s.nama,
      jumlahAyat: s.jumlahAyat,
      ayatHafal: hafal,
      persentase,
      tuntas: hafal >= s.jumlahAyat,
    };
  });

  const surahTuntas = perSurah.filter((s) => s.tuntas).length;

  // Hitung total ayat aktual per juz dari Surah & JuzBatas
  const totalAyatPerJuz = new Map<number, number>();
  for (const s of surahList) {
    for (let a = 1; a <= s.jumlahAyat; a++) {
      const j = getJuzForAyat(s.id, a, juzBatas);
      totalAyatPerJuz.set(j, (totalAyatPerJuz.get(j) || 0) + 1);
    }
  }

  const perJuz = Array.from({ length: 30 }, (_, idx) => {
    const juz = idx + 1;
    const totalAyatJuz = totalAyatPerJuz.get(juz) || 0;
    const ayatHafal = countByJuz.get(juz) || 0;
    const persentase = totalAyatJuz ? Math.round((ayatHafal / totalAyatJuz) * 10000) / 100 : 0;
    const status: "BELUM" | "SEBAGIAN" | "TUNTAS" =
      ayatHafal === 0 ? "BELUM" : ayatHafal >= totalAyatJuz ? "TUNTAS" : "SEBAGIAN";
    return {
      juz,
      totalAyat: totalAyatJuz,
      ayatHafal,
      persentase,
      status,
    };
  });

  const juzTuntas = perJuz.filter((j) => j.status === "TUNTAS").length;

  // Hitung terakhir setor & streak hari berurutan dari tanggal setoran terbaru
  const uniqueIsoDates = Array.from(
    new Set(
      setoranDates.map((d) => new Date(d).toISOString().slice(0, 10))
    )
  ).sort((a, b) => b.localeCompare(a));

  const terakhirSetor = uniqueIsoDates[0] || null;
  let streakHari = 0;
  if (uniqueIsoDates.length > 0) {
    streakHari = 1;
    for (let i = 1; i < uniqueIsoDates.length; i++) {
      const prev = new Date(`${uniqueIsoDates[i - 1]}T00:00:00Z`).getTime();
      const cur = new Date(`${uniqueIsoDates[i]}T00:00:00Z`).getTime();
      if (Math.round((prev - cur) / 86400000) === 1) {
        streakHari++;
      } else {
        break;
      }
    }
  }

  return {
    totalAyat,
    totalAyatQuran,
    persentaseTotal,
    surahTuntas,
    juzTuntas,
    terakhirSetor,
    streakHari,
    perJuz,
    perSurah: perSurah.filter((s) => s.ayatHafal > 0),
  };
}

export async function loadQuranReference() {
  const [dbSurah, dbJuz] = await Promise.all([
    prisma.surah?.findMany ? prisma.surah.findMany({ orderBy: { id: "asc" } }).catch(() => []) : Promise.resolve([]),
    prisma.juzBatas?.findMany ? prisma.juzBatas.findMany({ orderBy: { juz: "asc" } }).catch(() => []) : Promise.resolve([]),
  ]);
  return {
    surahList: dbSurah.length === 114 ? dbSurah : SURAH_114,
    juzBatas: dbJuz.length === 30 ? dbJuz : JUZ_30,
  };
}

export async function recordSetoran(
  tx: any,
  input: {
    siswaId: string;
    guruId: string;
    semesterId: string;
    halaqahId?: string | null;
    tanggal: Date;
    jenis: "ZIYADAH" | "MURAJAAH";
    surahMulaiId: number;
    ayatMulai: number;
    surahSelesaiId: number;
    ayatSelesai: number;
    nilaiTajwid: number;
    nilaiMakhraj: number;
    nilaiKelancaran: number;
    status: "LANCAR" | "PERLU_PERBAIKAN" | "ULANG";
    catatan?: string | null;
  },
  surahList: SurahRef[],
  weights: TahfidzWeights
) {
  const ayatItems = expandAyatRange(
    surahList,
    input.surahMulaiId,
    input.ayatMulai,
    input.surahSelesaiId,
    input.ayatSelesai
  );
  const jumlahAyat = ayatItems.length;
  const nilaiAkhir = computeTahfidzNilaiAkhir(
    input.nilaiTajwid,
    input.nilaiMakhraj,
    input.nilaiKelancaran,
    weights
  );

  if (input.jenis === "MURAJAAH") {
    const existing = await tx.progresAyatHafalan.findMany({
      where: {
        siswaId: input.siswaId,
        OR: ayatItems.map((it) => ({ surahId: it.surahId, ayat: it.ayat })),
      },
      select: { surahId: true, ayat: true },
    });
    const existingSet = new Set(existing.map((e: any) => `${e.surahId}:${e.ayat}`));
    const missing = ayatItems.filter((it) => !existingSet.has(`${it.surahId}:${it.ayat}`));
    if (missing.length > 0) {
      throw new AppError(
        400,
        "VALIDATION_ERROR",
        `Murajaah ditolak: masih ada ${missing.length} ayat dalam rentang yang belum dihafal (contoh Surah ${missing[0].surahId}:${missing[0].ayat})`
      );
    }
  }

  const created = await tx.setoranTahfidz.create({
    data: {
      siswaId: input.siswaId,
      guruId: input.guruId,
      semesterId: input.semesterId,
      halaqahId: input.halaqahId ?? null,
      tanggal: input.tanggal,
      jenis: input.jenis,
      surahMulaiId: input.surahMulaiId,
      ayatMulai: input.ayatMulai,
      surahSelesaiId: input.surahSelesaiId,
      ayatSelesai: input.ayatSelesai,
      jumlahAyat,
      nilaiTajwid: input.nilaiTajwid,
      nilaiMakhraj: input.nilaiMakhraj,
      nilaiKelancaran: input.nilaiKelancaran,
      nilaiAkhir,
      status: input.status,
      catatan: input.catatan ?? null,
    },
  });

  if (input.jenis === "ZIYADAH" && input.status === "LANCAR") {
    await tx.progresAyatHafalan.createMany({
      data: ayatItems.map((it) => ({
        siswaId: input.siswaId,
        surahId: it.surahId,
        ayat: it.ayat,
        pertamaLancarAt: input.tanggal,
      })),
      skipDuplicates: true,
    });
  } else if (input.jenis === "MURAJAAH") {
    await tx.progresAyatHafalan.updateMany({
      where: {
        siswaId: input.siswaId,
        OR: ayatItems.map((it) => ({ surahId: it.surahId, ayat: it.ayat })),
      },
      data: {
        terakhirDimurajaahAt: input.tanggal,
      },
    });
  }

  return created;
}

export async function rebuildProgres(tx: any, siswaId: string, surahList: SurahRef[]) {
  const allSetoran = await tx.setoranTahfidz.findMany({
    where: { siswaId },
    orderBy: [{ tanggal: "asc" }, { createdAt: "asc" }],
  });

  await tx.progresAyatHafalan.deleteMany({ where: { siswaId } });

  const ayatMap = new Map<string, { surahId: number; ayat: number; pertamaLancarAt: Date; terakhirDimurajaahAt: Date | null }>();

  for (const s of allSetoran) {
    const items = expandAyatRange(surahList, s.surahMulaiId, s.ayatMulai, s.surahSelesaiId, s.ayatSelesai);
    if (s.jenis === "ZIYADAH" && s.status === "LANCAR") {
      for (const it of items) {
        const key = `${it.surahId}:${it.ayat}`;
        if (!ayatMap.has(key)) {
          ayatMap.set(key, {
            surahId: it.surahId,
            ayat: it.ayat,
            pertamaLancarAt: new Date(s.tanggal),
            terakhirDimurajaahAt: null,
          });
        }
      }
    } else if (s.jenis === "MURAJAAH") {
      for (const it of items) {
        const key = `${it.surahId}:${it.ayat}`;
        const existing = ayatMap.get(key);
        if (existing) {
          const tgl = new Date(s.tanggal);
          if (!existing.terakhirDimurajaahAt || tgl > existing.terakhirDimurajaahAt) {
            existing.terakhirDimurajaahAt = tgl;
          }
        }
      }
    }
  }

  if (ayatMap.size > 0) {
    await tx.progresAyatHafalan.createMany({
      data: Array.from(ayatMap.values()).map((v) => ({
        siswaId,
        surahId: v.surahId,
        ayat: v.ayat,
        pertamaLancarAt: v.pertamaLancarAt,
        terakhirDimurajaahAt: v.terakhirDimurajaahAt,
      })),
      skipDuplicates: true,
    });
  }
}

export async function getSiswaTahfidzProgress(siswaId: string, semesterId?: string, includeGuru = true) {
  const [siswa, ref, progresRows, setoranList, activeSem] = await Promise.all([
    prisma.siswa.findUnique({ where: { id: siswaId }, select: { id: true, nama: true, nis: true, kelasId: true, deletedAt: true } }),
    loadQuranReference(),
    prisma.progresAyatHafalan?.findMany
      ? prisma.progresAyatHafalan.findMany({ where: { siswaId } }).catch(() => [])
      : Promise.resolve([]),
    prisma.setoranTahfidz?.findMany
      ? prisma.setoranTahfidz
          .findMany({
            where: { siswaId },
            include: {
              surahMulai: { select: { id: true, nama: true } },
              surahSelesai: { select: { id: true, nama: true } },
              ...(includeGuru ? { guru: { select: { id: true, nama: true } } } : {}),
            },
            orderBy: [{ tanggal: "desc" }, { createdAt: "desc" }],
          })
          .catch(() => [])
      : Promise.resolve([]),
    semesterId
      ? prisma.semester.findUnique({ where: { id: semesterId }, include: { tahunAjaran: true } }).catch(() => null)
      : getActiveSemester().catch(() => null),
  ]);

  if (!siswa || siswa.deletedAt) {
    return null;
  }

  const stats = computeProgressStats(
    progresRows,
    ref.surahList,
    ref.juzBatas,
    setoranList.map((s) => s.tanggal)
  );

  // Hitung target & capaian semester
  let target: { targetAyat: number; capaianAyat: number; persentaseTarget: number; keterangan?: string | null } | null = null;
  if (activeSem && prisma.targetTahfidz?.findFirst) {
    const [targetSiswa, targetKelas] = await Promise.all([
      prisma.targetTahfidz.findFirst({ where: { semesterId: activeSem.id, siswaId } }).catch(() => null),
      siswa.kelasId
        ? prisma.targetTahfidz.findFirst({ where: { semesterId: activeSem.id, kelasId: siswa.kelasId } }).catch(() => null)
        : Promise.resolve(null),
    ]);
    const effectiveTarget = targetSiswa ?? targetKelas;
    if (effectiveTarget) {
      const startDate = activeSem.tahunAjaran?.tanggalMulai;
      const endDate = activeSem.tahunAjaran?.tanggalSelesai;
      const capaianAyat = progresRows.filter((p) => {
        if (!startDate || !endDate) return true;
        const t = new Date(p.pertamaLancarAt);
        return t >= startDate && t <= endDate;
      }).length;
      const persentaseTarget = effectiveTarget.targetAyat
        ? Math.min(100, Math.round((capaianAyat / effectiveTarget.targetAyat) * 10000) / 100)
        : 0;
      target = {
        targetAyat: effectiveTarget.targetAyat,
        capaianAyat,
        persentaseTarget,
        keterangan: effectiveTarget.keterangan,
      };
    }
  }

  const riwayatTerakhir = setoranList.slice(0, 10).map((s: any) => ({
    id: s.id,
    tanggal: s.tanggal,
    jenis: s.jenis,
    surahMulaiId: s.surahMulaiId,
    surahMulaiNama: s.surahMulai?.nama,
    ayatMulai: s.ayatMulai,
    surahSelesaiId: s.surahSelesaiId,
    surahSelesaiNama: s.surahSelesai?.nama,
    ayatSelesai: s.ayatSelesai,
    jumlahAyat: s.jumlahAyat,
    nilaiTajwid: Number(s.nilaiTajwid),
    nilaiMakhraj: Number(s.nilaiMakhraj),
    nilaiKelancaran: Number(s.nilaiKelancaran),
    nilaiAkhir: Number(s.nilaiAkhir),
    status: s.status,
    catatan: s.catatan,
    ...(includeGuru && s.guru ? { guruNama: s.guru.nama } : {}),
  }));

  return {
    siswa: { id: siswa.id, nama: siswa.nama, nis: siswa.nis, kelasId: siswa.kelasId },
    ...stats,
    target,
    riwayatTerakhir,
  };
}
