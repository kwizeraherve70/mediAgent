import { pino } from 'pino';
import request from 'supertest';

import { createPrismaClient, type StaffRole } from '@mediagent/db';

import { createApp, type AppDeps } from '@/app';
import type { EmailMessage, Mailer, SmsSender } from '@/infra/messaging';
import { createTokenSigner } from '@/lib/jwt';
import { hashPassword } from '@/lib/password';
import { createMemoryRateLimiter } from '@/lib/rate-limiter';

import { testDatabaseUrl } from './setup/database-url';

export const testPrisma = createPrismaClient(testDatabaseUrl());

export const TEST_PASSWORD = 'CorrectHorse42!';

/** Empties every table (except Prisma's migration history) between tests. */
export async function resetDatabase(): Promise<void> {
  const rows = await testPrisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  if (rows.length === 0) return;
  const tables = rows.map((r) => `"public"."${r.tablename}"`).join(', ');
  await testPrisma.$executeRawUnsafe(`TRUNCATE TABLE ${tables} RESTART IDENTITY CASCADE`);
}

export class FakeSms implements SmsSender {
  readonly sent: { to: string; body: string }[] = [];
  async send(to: string, body: string) {
    this.sent.push({ to, body });
  }
  lastCode(): string {
    const match = this.sent.at(-1)?.body.match(/\b(\d{6})\b/);
    if (!match?.[1]) throw new Error('No OTP has been sent');
    return match[1];
  }
}

export class FakeMailer implements Mailer {
  readonly sent: EmailMessage[] = [];
  async send(message: EmailMessage) {
    this.sent.push(message);
  }
  lastToken(): string {
    const match = this.sent.at(-1)?.text.match(/token=([A-Za-z0-9_\-%]+)/);
    if (!match?.[1]) throw new Error('No email with a token has been sent');
    return decodeURIComponent(match[1]);
  }
}

/** A controllable clock: starts at real time, can be moved forward. */
export function createTestClock() {
  let offsetMs = 0;
  return {
    now: () => new Date(Date.now() + offsetMs),
    advanceSeconds(seconds: number) {
      offsetMs += seconds * 1000;
    },
  };
}

/** Builds the real app against the test database, with fakes for SMS, email, and time. */
export function createTestApp(overrides: Partial<AppDeps> = {}) {
  const sms = new FakeSms();
  const mailer = new FakeMailer();
  const clock = createTestClock();
  const app = createApp({
    logger: pino({ level: 'silent' }),
    prisma: testPrisma,
    corsOrigins: ['http://localhost:3000'],
    clock: clock.now,
    signer: createTokenSigner({
      secret: 'test-secret-test-secret-test-secret-42',
      issuer: 'mediagent-api',
      accessTtlSeconds: 900,
    }),
    rateLimiter: createMemoryRateLimiter(),
    sms,
    mailer,
    config: { webUrl: 'http://localhost:3000', secureCookies: false, refreshTokenTtlDays: 30 },
    healthChecks: {},
    ...overrides,
  });
  return { app, sms, mailer, clock };
}

let passwordHashCache: Promise<string> | undefined;

export async function createStaff(options: {
  email: string;
  memberships?: { hospitalId: string; role: StaffRole }[];
  isSuperAdmin?: boolean;
  isActive?: boolean;
}) {
  passwordHashCache ??= hashPassword(TEST_PASSWORD);
  return testPrisma.user.create({
    data: {
      email: options.email,
      fullName: options.email.split('@')[0] ?? 'Staff',
      passwordHash: await passwordHashCache,
      isSuperAdmin: options.isSuperAdmin ?? false,
      isActive: options.isActive ?? true,
      memberships: { create: options.memberships ?? [] },
    },
  });
}

/** Two hospitals with one user per role — the standard fixture for tenancy tests. */
export async function seedTwoTenants() {
  const hospitalA = await testPrisma.hospital.create({
    data: { slug: 'hospital-a', name: 'Hospital A' },
  });
  const hospitalB = await testPrisma.hospital.create({
    data: { slug: 'hospital-b', name: 'Hospital B', defaultLocale: 'fr' },
  });
  const users = {
    superAdmin: await createStaff({ email: 'super@platform.test', isSuperAdmin: true }),
    adminA: await createStaff({
      email: 'admin@a.test',
      memberships: [{ hospitalId: hospitalA.id, role: 'HOSPITAL_ADMIN' }],
    }),
    receptionA: await createStaff({
      email: 'reception@a.test',
      memberships: [{ hospitalId: hospitalA.id, role: 'RECEPTIONIST' }],
    }),
    doctorA: await createStaff({
      email: 'doctor@a.test',
      memberships: [{ hospitalId: hospitalA.id, role: 'DOCTOR' }],
    }),
    adminB: await createStaff({
      email: 'admin@b.test',
      memberships: [{ hospitalId: hospitalB.id, role: 'HOSPITAL_ADMIN' }],
    }),
  };
  return { hospitalA, hospitalB, users };
}

type App = ReturnType<typeof createTestApp>['app'];

export async function loginStaff(app: App, email: string, password = TEST_PASSWORD) {
  const res = await request(app).post('/api/v1/auth/login').send({ email, password });
  if (res.status !== 200) throw new Error(`login failed for ${email}: ${res.status}`);
  return { accessToken: res.body.accessToken as string, cookie: refreshCookie(res, 'ma_rt') };
}

export async function loginPatient(
  ctx: ReturnType<typeof createTestApp>,
  hospitalSlug: string,
  phone: string,
) {
  await request(ctx.app).post('/api/v1/auth/patient/otp').send({ hospitalSlug, phone }).expect(202);
  const res = await request(ctx.app)
    .post('/api/v1/auth/patient/verify')
    .send({ hospitalSlug, phone, code: ctx.sms.lastCode() })
    .expect(200);
  return {
    accessToken: res.body.accessToken as string,
    patientId: res.body.patient.id as string,
    cookie: refreshCookie(res, 'ma_prt'),
  };
}

/** Extracts `name=value` of a Set-Cookie header, ready to send back in a Cookie header. */
export function refreshCookie(res: request.Response, name: string): string {
  const header = res.headers['set-cookie'] as unknown as string[] | undefined;
  const cookie = header?.find((c) => c.startsWith(`${name}=`));
  if (!cookie) throw new Error(`No ${name} cookie set`);
  return cookie.split(';')[0] ?? '';
}

/** A department + doctor profile for an existing user — used by Phase 2 tests. */
export async function createDoctorFixture(hospitalId: string, userId: string, name = 'Cardiology') {
  const department = await testPrisma.department.create({
    data: { hospitalId, name, serviceKeywords: ['heart'] },
  });
  const doctor = await testPrisma.doctor.create({
    data: { hospitalId, userId, departmentId: department.id, title: 'Cardiologist' },
  });
  return { department, doctor };
}

/** Authorised request helpers bound to an app. */
export function asUser(app: ReturnType<typeof createTestApp>['app'], token: string) {
  const auth = (r: request.Test) => r.set('Authorization', `Bearer ${token}`);
  return {
    get: (path: string) => auth(request(app).get(path)),
    post: (path: string, body?: object) => auth(request(app).post(path)).send(body ?? {}),
    put: (path: string, body: object) => auth(request(app).put(path)).send(body),
    patch: (path: string, body: object) => auth(request(app).patch(path)).send(body),
    delete: (path: string) => auth(request(app).delete(path)),
  };
}
