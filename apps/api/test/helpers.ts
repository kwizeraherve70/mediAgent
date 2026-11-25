import { pino } from 'pino';
import request from 'supertest';

import { createPrismaClient, type StaffRole } from '@mediagent/db';

import { createApp, type AppDeps } from '@/app';
import { DeliveryError, type EmailMessage, type Mailer } from '@/infra/messaging';
import { createTokenSigner } from '@/lib/jwt';
import { hashPassword } from '@/lib/password';
import { createMemoryRateLimiter } from '@/lib/rate-limiter';
import type { NotificationQueue } from '@/modules/notifications/queue';

import { testDatabaseUrl } from './setup/database-url';

export const testPrisma = createPrismaClient(testDatabaseUrl());

export const TEST_PASSWORD = 'CorrectHorse42!';

/**
 * Empties every table between tests, including the agent's LangGraph checkpoints — except the
 * migration history of Prisma and of the checkpointer.
 */
export async function resetDatabase(): Promise<void> {
  const rows = await testPrisma.$queryRaw<{ schemaname: string; tablename: string }[]>`
    SELECT schemaname, tablename FROM pg_tables
    WHERE schemaname IN ('public', 'langgraph')
      AND tablename NOT IN ('_prisma_migrations', 'checkpoint_migrations')`;
  if (rows.length === 0) return;
  const tables = rows.map((r) => `"${r.schemaname}"."${r.tablename}"`).join(', ');
  await testPrisma.$executeRawUnsafe(`TRUNCATE TABLE ${tables} RESTART IDENTITY CASCADE`);
}

export class FakeMailer implements Mailer {
  readonly sent: EmailMessage[] = [];
  /** Set to simulate an email server outage (temporary) or a refused message (permanent). */
  failure: 'down' | 'reject' | null = null;
  async send(message: EmailMessage) {
    if (this.failure) {
      throw new DeliveryError(`fake mailer ${this.failure}`, this.failure === 'reject');
    }
    this.sent.push(message);
    return { providerMessageId: `email-${this.sent.length}` };
  }
  /** The 6-digit login code in the latest email (to `to`, when given). */
  lastCode(to?: string): string {
    const message = [...this.sent].reverse().find((m) => !to || m.to === to);
    const match = message?.text.match(/\b(\d{6})\b/);
    if (!match?.[1]) throw new Error('No login code has been sent');
    return match[1];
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

/** Records queue calls; tests run the pipeline by calling the relay and delivery directly. */
export class FakeNotificationQueue implements NotificationQueue {
  readonly enqueued: { id: string; runAt: Date }[] = [];
  readonly removed: string[] = [];
  readonly requeued: string[] = [];
  async enqueue(id: string, runAt: Date) {
    this.enqueued.push({ id, runAt });
  }
  async remove(id: string) {
    this.removed.push(id);
  }
  async requeue(id: string) {
    this.requeued.push(id);
  }
}

/** Builds the real app against the test database, with fakes for email, queue, and time. */
export function createTestApp(overrides: Partial<AppDeps> = {}) {
  const mailer = new FakeMailer();
  const clock = createTestClock();
  const queue = new FakeNotificationQueue();
  let outboxSignals = 0;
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
    mailer,
    config: { webUrl: 'http://localhost:3000', secureCookies: false, refreshTokenTtlDays: 30 },
    healthChecks: {},
    agent: null,
    notificationQueue: queue,
    signalOutbox: () => {
      outboxSignals += 1;
    },
    ...overrides,
  });
  return { app, mailer, clock, queue, outboxSignals: () => outboxSignals };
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
  email: string,
) {
  await request(ctx.app).post('/api/v1/auth/patient/otp').send({ hospitalSlug, email }).expect(202);
  const res = await request(ctx.app)
    .post('/api/v1/auth/patient/verify')
    .send({
      hospitalSlug,
      email,
      code: ctx.mailer.lastCode(email.trim().toLowerCase()),
      acceptPrivacy: true,
    })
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
