/**
 * Development seed. Uses obviously fake data only (see context/code-standards.md).
 * The brief's sample names (CityCare Hospital) are allowed here and nowhere in production copy.
 *
 * Dev login credentials (local development only — never use in staging/production):
 *   every seeded staff account uses the password in DEV_PASSWORD below.
 *
 *   superadmin@mediagent.test        platform super admin
 *   admin@citycare.test              CityCare · HOSPITAL_ADMIN
 *   reception@citycare.test          CityCare · RECEPTIONIST
 *   dr.doe@citycare.test             CityCare · DOCTOR
 *   admin@hillside.test              Hillside Clinic · HOSPITAL_ADMIN (second tenant, for isolation checks)
 *
 * Re-running the seed is safe: records are upserted by their unique keys.
 */
import path from 'node:path';

import { hash } from '@node-rs/argon2';
import { config as loadEnv } from 'dotenv';

import { createPrismaClient } from '../src/client';
import type { StaffRole } from '../src/generated/prisma/enums';

loadEnv({ path: path.resolve(import.meta.dirname, '../../../.env'), quiet: true });

const DEV_PASSWORD = 'DevPassword123!';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is not set');
if (process.env.NODE_ENV === 'production') throw new Error('Refusing to seed in production');

const prisma = createPrismaClient(databaseUrl);

async function upsertHospital(slug: string, name: string) {
  return prisma.hospital.upsert({
    where: { slug },
    update: {},
    create: { slug, name, address: '[Address]', phone: '[Phone]', email: `info@${slug}.test` },
  });
}

async function upsertStaff(
  email: string,
  fullName: string,
  passwordHash: string,
  membership?: { hospitalId: string; role: StaffRole },
  isSuperAdmin = false,
) {
  const user = await prisma.user.upsert({
    where: { email },
    update: {},
    create: { email, fullName, passwordHash, isSuperAdmin, emailVerifiedAt: new Date() },
  });
  if (membership) {
    await prisma.membership.upsert({
      where: { userId_hospitalId: { userId: user.id, hospitalId: membership.hospitalId } },
      update: { role: membership.role },
      create: { userId: user.id, ...membership },
    });
  }
  return user;
}

async function main(): Promise<void> {
  const passwordHash = await hash(DEV_PASSWORD);

  const citycare = await upsertHospital('citycare', 'CityCare Hospital');
  const hillside = await upsertHospital('hillside', 'Hillside Clinic');

  await upsertStaff('superadmin@mediagent.test', 'Platform Admin', passwordHash, undefined, true);
  await upsertStaff('admin@citycare.test', 'CityCare Admin', passwordHash, {
    hospitalId: citycare.id,
    role: 'HOSPITAL_ADMIN',
  });
  await upsertStaff('reception@citycare.test', 'CityCare Reception', passwordHash, {
    hospitalId: citycare.id,
    role: 'RECEPTIONIST',
  });
  await upsertStaff('dr.doe@citycare.test', 'Dr. John Doe', passwordHash, {
    hospitalId: citycare.id,
    role: 'DOCTOR',
  });
  await upsertStaff('admin@hillside.test', 'Hillside Admin', passwordHash, {
    hospitalId: hillside.id,
    role: 'HOSPITAL_ADMIN',
  });

  await prisma.patient.upsert({
    where: { hospitalId_phoneE164: { hospitalId: citycare.id, phoneE164: '+250780000001' } },
    update: {},
    create: { hospitalId: citycare.id, phoneE164: '+250780000001', fullName: 'Test Patient' },
  });

  process.stdout.write('Seed complete: 2 hospitals, 5 staff accounts, 1 patient.\n');
}

try {
  await main();
} finally {
  await prisma.$disconnect();
}

export {};
