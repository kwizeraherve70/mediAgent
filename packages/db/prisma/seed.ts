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

/** Configuration from the brief's example: Dr. John Doe, cardiologist, Mon–Fri 08:00–17:00. */
async function seedCityCareConfiguration(hospitalId: string, drDoeUserId: string) {
  const departments = [
    {
      name: 'Cardiology',
      description: 'Heart and blood vessel consultations.',
      serviceKeywords: ['heart', 'cardiologist', 'blood pressure', 'umutima', 'cœur'],
    },
    {
      name: 'Pediatrics',
      description: 'Consultations for babies, children and teenagers.',
      serviceKeywords: ['child', 'children', 'baby', 'pediatrician', 'umwana', 'enfant'],
    },
    {
      name: 'Dentistry',
      description: 'Dental check-ups and treatment.',
      serviceKeywords: ['tooth', 'teeth', 'dentist', 'iryinyo', 'dent'],
    },
  ];
  const saved = [];
  for (const [index, department] of departments.entries()) {
    saved.push(
      await prisma.department.upsert({
        where: { hospitalId_name: { hospitalId, name: department.name } },
        update: {},
        create: { hospitalId, sortOrder: index, ...department },
      }),
    );
  }

  const doctor = await prisma.doctor.upsert({
    where: { hospitalId_userId: { hospitalId, userId: drDoeUserId } },
    update: {},
    create: {
      hospitalId,
      userId: drDoeUserId,
      departmentId: saved[0]?.id ?? null,
      title: 'Cardiologist',
      slotMinutes: 30,
      maxDailyBookings: 15,
      minNoticeMinutes: 120,
    },
  });

  // Weekly schedule is replaced on every run so it always matches this file.
  const weekdays = [1, 2, 3, 4, 5];
  await prisma.workingHours.deleteMany({ where: { doctorId: doctor.id } });
  await prisma.scheduleBreak.deleteMany({ where: { doctorId: doctor.id } });
  await prisma.workingHours.createMany({
    data: weekdays.map((weekday) => ({
      hospitalId,
      doctorId: doctor.id,
      weekday,
      startMinute: 8 * 60,
      endMinute: 17 * 60,
    })),
  });
  await prisma.scheduleBreak.createMany({
    data: weekdays.map((weekday) => ({
      hospitalId,
      doctorId: doctor.id,
      weekday,
      startMinute: 12 * 60,
      endMinute: 13 * 60,
    })),
  });

  await prisma.operatingHours.deleteMany({ where: { hospitalId } });
  await prisma.operatingHours.createMany({
    data: [
      ...weekdays.map((weekday) => ({
        hospitalId,
        weekday,
        openMinute: 7 * 60,
        closeMinute: 18 * 60,
      })),
      { hospitalId, weekday: 6, openMinute: 8 * 60, closeMinute: 13 * 60 },
    ],
  });

  await prisma.bookingPolicy.upsert({
    where: { hospitalId },
    update: {},
    create: { hospitalId },
  });

  await prisma.holiday.upsert({
    where: { hospitalId_date: { hospitalId, date: new Date('2027-01-01T00:00:00.000Z') } },
    update: {},
    create: { hospitalId, date: new Date('2027-01-01T00:00:00.000Z'), name: 'New Year (sample)' },
  });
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
  const drDoe = await upsertStaff('dr.doe@citycare.test', 'Dr. John Doe', passwordHash, {
    hospitalId: citycare.id,
    role: 'DOCTOR',
  });
  await upsertStaff('admin@hillside.test', 'Hillside Admin', passwordHash, {
    hospitalId: hillside.id,
    role: 'HOSPITAL_ADMIN',
  });

  await prisma.patient.upsert({
    where: { hospitalId_email: { hospitalId: citycare.id, email: 'patient@citycare.test' } },
    update: {},
    create: {
      hospitalId: citycare.id,
      email: 'patient@citycare.test',
      phoneE164: '+250780000001',
      fullName: 'Test Patient',
    },
  });

  await seedCityCareConfiguration(citycare.id, drDoe.id);

  process.stdout.write(
    'Seed complete: 2 hospitals, 5 staff accounts, 1 patient, CityCare departments + Dr. Doe schedule.\n',
  );
}

try {
  await main();
} finally {
  await prisma.$disconnect();
}

export {};
