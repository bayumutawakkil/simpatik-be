import {
  PrismaClient,
  RolePengguna,
  JenisKelamin,
  TingkatPrestasi,
  StatusVerifikasi,
  NamaSemester,
  HubunganWali,
  JenisSetoran,
  StatusSetoran,
} from "@prisma/client";
import bcrypt from "bcryptjs";
import { JUZ_30, SURAH_114 } from "../src/data/quranReference";
import { expandAyatRange } from "../src/services/tahfidz.service";

const prisma = new PrismaClient();

async function main() {
  console.log("Memulai proses seeding basis data SIMPATIK...");

  // 1. Pengaturan Sistem
  await prisma.pengaturanSistem.upsert({
    where: { kunci: "ATTENDANCE_THRESHOLD" },
    update: {},
    create: { kunci: "ATTENDANCE_THRESHOLD", nilai: "75", keterangan: "Ambang batas minimum persentase kehadiran (%)" },
  });
  await prisma.pengaturanSistem.upsert({
    where: { kunci: "NILAI_DROP_THRESHOLD" },
    update: {},
    create: { kunci: "NILAI_DROP_THRESHOLD", nilai: "10", keterangan: "Ambang batas penurunan nilai rata-rata poin" },
  });
  await prisma.pengaturanSistem.upsert({
    where: { kunci: "TAHFIDZ_MUHAFIZ_KELOLA_ANGGOTA" },
    update: {},
    create: { kunci: "TAHFIDZ_MUHAFIZ_KELOLA_ANGGOTA", nilai: "false", keterangan: "Apakah muhafiz boleh mengelola anggota halaqahnya sendiri" },
  });

  // 2. Users
  const pwAdmin = await bcrypt.hash("AdminSimpatik2026!", 10);
  const pwGuru = await bcrypt.hash("GuruSimpatik2026!", 10);
  const pwKepsek = await bcrypt.hash("KepsekSimpatik2026!", 10);
  const pwOrtu = await bcrypt.hash("OrtuSimpatik2026!", 10);

  const adminTest = await prisma.user.upsert({
    where: { email: "admin@simpatik.test" },
    update: { passwordHash: pwAdmin, isActive: true },
    create: { name: "Administrator Utama", email: "admin@simpatik.test", passwordHash: pwAdmin, role: RolePengguna.ADMIN, isActive: true },
  });

  await prisma.user.upsert({
    where: { email: "admin@simpatik.local" },
    update: { passwordHash: pwAdmin, isActive: true },
    create: { name: "Administrator Lokal", email: "admin@simpatik.local", passwordHash: pwAdmin, role: RolePengguna.ADMIN, isActive: true },
  });

  await prisma.user.upsert({
    where: { email: "kepsek@simpatik.test" },
    update: { passwordHash: pwKepsek, isActive: true },
    create: { name: "Kepala Sekolah", email: "kepsek@simpatik.test", passwordHash: pwKepsek, role: RolePengguna.KEPSEK, isActive: true },
  });

  const guruBambang = await prisma.user.upsert({
    where: { email: "bambang@simpatik.test" },
    update: { passwordHash: pwGuru, isActive: true },
    create: { name: "Bambang Sudarmanto, M.Pd.", email: "bambang@simpatik.test", passwordHash: pwGuru, role: RolePengguna.GURU, isActive: true },
  });

  const guruSiti = await prisma.user.upsert({
    where: { email: "siti.rahmawati@simpatik.test" },
    update: { passwordHash: pwGuru, isActive: true },
    create: { name: "Siti Rahmawati, S.Si.", email: "siti.rahmawati@simpatik.test", passwordHash: pwGuru, role: RolePengguna.GURU, isActive: true },
  });

  const ortuAulia = await prisma.user.upsert({
    where: { email: "ortu.aulia@simpatik.test" },
    update: { passwordHash: pwOrtu, isActive: true },
    create: {
      name: "Bapak Rahmat (Wali Aulia & Fikri)",
      email: "ortu.aulia@simpatik.test",
      passwordHash: pwOrtu,
      role: RolePengguna.ORANG_TUA,
      isActive: true,
      mustChangePassword: false,
    },
  });

  // 3. Guru Profil
  const profilBambang = await prisma.guru.upsert({
    where: { nip: "198001012005011001" },
    update: { userId: guruBambang.id },
    create: {
      userId: guruBambang.id,
      nip: "198001012005011001",
      nama: "Bambang Sudarmanto, M.Pd.",
      noTelepon: "081234567890",
      alamat: "Jl. Pendidikan No. 10, Padang",
    },
  });

  const profilSiti = await prisma.guru.upsert({
    where: { nip: "198502022008012002" },
    update: { userId: guruSiti.id },
    create: {
      userId: guruSiti.id,
      nip: "198502022008012002",
      nama: "Siti Rahmawati, S.Si.",
      noTelepon: "081298765432",
      alamat: "Jl. Merdeka No. 45, Padang",
    },
  });

  // 4. Kelas
  const kelasXIPA1 = await prisma.kelas.upsert({
    where: { nama_tahunAjaran: { nama: "X IPA 1", tahunAjaran: "2024/2025" } },
    update: { waliKelasId: profilBambang.id },
    create: { nama: "X IPA 1", tingkat: 10, tahunAjaran: "2024/2025", waliKelasId: profilBambang.id },
  });

  const kelasXIPA2 = await prisma.kelas.upsert({
    where: { nama_tahunAjaran: { nama: "X IPA 2", tahunAjaran: "2024/2025" } },
    update: { waliKelasId: profilSiti.id },
    create: { nama: "X IPA 2", tingkat: 10, tahunAjaran: "2024/2025", waliKelasId: profilSiti.id },
  });

  const kelasXIPS1 = await prisma.kelas.upsert({
    where: { nama_tahunAjaran: { nama: "X IPS 1", tahunAjaran: "2024/2025" } },
    update: {},
    create: { nama: "X IPS 1", tingkat: 10, tahunAjaran: "2024/2025" },
  });

  // 5. Mata Pelajaran
  const mapelMTK = await prisma.mataPelajaran.upsert({
    where: { kode: "MTK" },
    update: {},
    create: { kode: "MTK", nama: "Matematika" },
  });

  const mapelIPA = await prisma.mataPelajaran.upsert({
    where: { kode: "IPA" },
    update: {},
    create: { kode: "IPA", nama: "Ilmu Pengetahuan Alam" },
  });

  const mapelIND = await prisma.mataPelajaran.upsert({
    where: { kode: "IND" },
    update: {},
    create: { kode: "IND", nama: "Bahasa Indonesia" },
  });

  // 6. Penugasan Guru
  await prisma.penugasanGuru.upsert({
    where: { guruId_kelasId_mataPelajaranId: { guruId: profilBambang.id, kelasId: kelasXIPA1.id, mataPelajaranId: mapelMTK.id } },
    update: {},
    create: { guruId: profilBambang.id, kelasId: kelasXIPA1.id, mataPelajaranId: mapelMTK.id },
  });

  await prisma.penugasanGuru.upsert({
    where: { guruId_kelasId_mataPelajaranId: { guruId: profilBambang.id, kelasId: kelasXIPA2.id, mataPelajaranId: mapelMTK.id } },
    update: {},
    create: { guruId: profilBambang.id, kelasId: kelasXIPA2.id, mataPelajaranId: mapelMTK.id },
  });

  await prisma.penugasanGuru.upsert({
    where: { guruId_kelasId_mataPelajaranId: { guruId: profilSiti.id, kelasId: kelasXIPA1.id, mataPelajaranId: mapelIPA.id } },
    update: {},
    create: { guruId: profilSiti.id, kelasId: kelasXIPA1.id, mataPelajaranId: mapelIPA.id },
  });

  // 7. Siswa
  const siswaData = [
    { nis: "2024001", nama: "Aulia Rahma", jk: JenisKelamin.PEREMPUAN, tgl: new Date("2008-04-12"), kelasId: kelasXIPA1.id },
    { nis: "2024002", nama: "Fikri Ramadhan", jk: JenisKelamin.LAKI_LAKI, tgl: new Date("2008-08-20"), kelasId: kelasXIPA1.id },
    { nis: "2024003", nama: "Nabila Putri", jk: JenisKelamin.PEREMPUAN, tgl: new Date("2008-01-15"), kelasId: kelasXIPA1.id },
    { nis: "2024004", nama: "Rizky Maulana", jk: JenisKelamin.LAKI_LAKI, tgl: new Date("2008-06-03"), kelasId: kelasXIPA2.id },
    { nis: "2024005", nama: "Siti Khadijah", jk: JenisKelamin.PEREMPUAN, tgl: new Date("2008-11-25"), kelasId: kelasXIPA2.id },
    { nis: "2024006", nama: "Daffa Alfarizi", jk: JenisKelamin.LAKI_LAKI, tgl: new Date("2008-09-09"), kelasId: kelasXIPS1.id },
  ];

  const siswaList = [];
  for (const s of siswaData) {
    const record = await prisma.siswa.upsert({
      where: { nis: s.nis },
      update: { nama: s.nama, kelasId: s.kelasId },
      create: {
        nis: s.nis,
        nama: s.nama,
        jenisKelamin: s.jk,
        tanggalLahir: s.tgl,
        kelasId: s.kelasId,
        alamat: "Kota Sawahlunto",
      },
    });
    siswaList.push(record);
  }

  // 8. Tahun Ajaran & Semester Aktif
  const ta2026 = await prisma.tahunAjaran.upsert({
    where: { nama: "2026/2027" },
    update: {},
    create: {
      nama: "2026/2027",
      tanggalMulai: new Date("2026-07-13"),
      tanggalSelesai: new Date("2027-06-18"),
    },
  });

  const existingAktif = await prisma.semester.findFirst({ where: { isAktif: true } });
  const semGanjil = await prisma.semester.upsert({
    where: { tahunAjaranId_nama: { tahunAjaranId: ta2026.id, nama: NamaSemester.GANJIL } },
    update: {},
    create: {
      tahunAjaranId: ta2026.id,
      nama: NamaSemester.GANJIL,
      isAktif: !existingAktif,
    },
  });

  // 9. Hubungkan Akun Orang Tua ke 2 Anak (Aulia & Fikri)
  for (let i = 0; i < Math.min(2, siswaList.length); i++) {
    await prisma.waliSiswa.upsert({
      where: { userId_siswaId: { userId: ortuAulia.id, siswaId: siswaList[i].id } },
      update: {},
      create: {
        userId: ortuAulia.id,
        siswaId: siswaList[i].id,
        hubungan: HubunganWali.AYAH,
        isPrimary: i === 0,
      },
    });
  }

  // 10. Referensi Al-Qur'an (114 Surah & 30 Juz)
  for (const s of SURAH_114) {
    await prisma.surah.upsert({
      where: { id: s.id },
      update: { nama: s.nama, jumlahAyat: s.jumlahAyat },
      create: { id: s.id, nama: s.nama, jumlahAyat: s.jumlahAyat },
    });
  }
  for (const j of JUZ_30) {
    await prisma.juzBatas.upsert({
      where: { juz: j.juz },
      update: { surahId: j.surahId, ayat: j.ayat },
      create: { juz: j.juz, surahId: j.surahId, ayat: j.ayat },
    });
  }

  // 11. Halaqah & Contoh Setoran Tahfidz
  let halaqahAlFatihah = await prisma.halaqah.findFirst({
    where: { nama: "Halaqah Al-Fatihah", semesterId: semGanjil.id },
  });
  if (!halaqahAlFatihah) {
    halaqahAlFatihah = await prisma.halaqah.create({
      data: {
        nama: "Halaqah Al-Fatihah",
        muhafizId: profilBambang.id,
        semesterId: semGanjil.id,
      },
    });
  }
  for (const s of siswaList.slice(0, 3)) {
    await prisma.halaqahAnggota.upsert({
      where: { halaqahId_siswaId: { halaqahId: halaqahAlFatihah.id, siswaId: s.id } },
      update: {},
      create: { halaqahId: halaqahAlFatihah.id, siswaId: s.id },
    });
  }

  const sAulia = siswaList[0];
  if (sAulia) {
    const existingSetoran = await prisma.setoranTahfidz.findFirst({
      where: { siswaId: sAulia.id, surahMulaiId: 78, ayatMulai: 1, surahSelesaiId: 78, ayatSelesai: 40 },
    });
    if (!existingSetoran) {
      await prisma.setoranTahfidz.create({
        data: {
          siswaId: sAulia.id,
          guruId: profilBambang.id,
          semesterId: semGanjil.id,
          halaqahId: halaqahAlFatihah.id,
          tanggal: new Date("2026-10-15"),
          jenis: JenisSetoran.ZIYADAH,
          surahMulaiId: 78,
          ayatMulai: 1,
          surahSelesaiId: 78,
          ayatSelesai: 40,
          jumlahAyat: 40,
          nilaiTajwid: 88,
          nilaiMakhraj: 90,
          nilaiKelancaran: 92,
          nilaiAkhir: 90.2,
          status: StatusSetoran.LANCAR,
          catatan: "Bacaan lancar, makhraj jelas.",
        },
      });
      const ayatItems = expandAyatRange(SURAH_114, 78, 1, 78, 40);
      await prisma.progresAyatHafalan.createMany({
        data: ayatItems.map((it) => ({
          siswaId: sAulia.id,
          surahId: it.surahId,
          ayat: it.ayat,
          pertamaLancarAt: new Date("2026-10-15"),
        })),
        skipDuplicates: true,
      });
    }

    const existing = await prisma.prestasi.findFirst({ where: { siswaId: sAulia.id, judul: "Juara 1 Tahfiz Al-Qur'an" } });
    if (!existing) {
      await prisma.prestasi.create({
        data: {
          siswaId: sAulia.id,
          semesterId: semGanjil.id,
          judul: "Juara 1 Tahfiz Al-Qur'an",
          bidang: "KEAGAMAAN",
          tingkat: TingkatPrestasi.KABUPATEN,
          peringkat: "Juara 1",
          tanggalPerolehan: new Date("2025-01-12"),
          penyelenggara: "Kemenag Kota Sawahlunto",
          dicatatOlehId: profilBambang.id,
          diverifikasiOlehId: adminTest.id,
          statusVerifikasi: StatusVerifikasi.DIVERIFIKASI,
          diverifikasiAt: new Date("2025-01-15"),
        },
      });
    }
  }

  console.log("Seeding data SIMPATIK selesai dengan sukses!");
}

main()
  .catch((e) => {
    console.error("Error during seeding:", e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
