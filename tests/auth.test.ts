import bcrypt from "bcryptjs";
import request from "supertest";
import { app } from "../src/app";
import { prisma } from "../src/config/prisma";

describe("auth", () => {
  const testEmail = `auth-test-${Date.now()}@simpatik.test`;
  const testPassword = "S1mpat1kTest!2026";
  let testUserId: string | null = null;

  beforeAll(async () => {
    const u = await prisma.user.create({
      data: {
        name: "Auth Test User",
        email: testEmail,
        passwordHash: await bcrypt.hash(testPassword, 10),
        role: "ADMIN",
        isActive: true,
      },
    });
    testUserId = u.id;
  });

  afterAll(async () => {
    if (testUserId) {
      await prisma.user.delete({ where: { id: testUserId } }).catch(() => undefined);
    }
    await prisma.$disconnect();
  });

  it("login success dengan hash password yang sah", async () => {
    const r = await request(app).post("/api/auth/login").send({ email: testEmail, password: testPassword });
    expect(r.status).toBe(200);
    expect(r.body.success).toBe(true);
    expect(r.body.data.accessToken).toBeDefined();
  });

  it("login fail dengan password salah", async () => {
    const r = await request(app).post("/api/auth/login").send({ email: "x@x.com", password: "wrong" });
    expect(r.status).toBe(401);
  });

  it("menolak backdoor password demo lama pada akun uji", async () => {
    const r = await request(app).post("/api/auth/login").send({ email: testEmail, password: "admin123" });
    expect(r.status).toBe(401);
  });
});
