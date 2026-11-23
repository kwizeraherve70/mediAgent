import { localToUtc, utcToLocalDate } from '@/lib/time';

import {
  asUser,
  createTestApp,
  loginStaff,
  resetDatabase,
  seedTwoTenants,
  testPrisma,
} from './helpers';

export const TZ = 'Africa/Kigali';

/**
 * Hospital A with a bookable doctor who works every day 08:00–17:00 (30-min slots, no notice),
 * a patient with a name, and signed-in admin / receptionist / doctor clients.
 */
export async function bookingFixture(doctorOverrides: Record<string, unknown> = {}) {
  await resetDatabase();
  const fixture = await seedTwoTenants();
  const ctx = createTestApp();
  const hospitalId = fixture.hospitalA.id;
  const doctor = await testPrisma.doctor.create({
    data: {
      hospitalId,
      userId: fixture.users.doctorA.id,
      title: 'Cardiologist',
      slotMinutes: 30,
      minNoticeMinutes: 0,
      ...doctorOverrides,
    },
  });
  await testPrisma.workingHours.createMany({
    data: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
      hospitalId,
      doctorId: doctor.id,
      weekday,
      startMinute: 480,
      endMinute: 1020,
    })),
  });
  const patient = await testPrisma.patient.create({
    data: {
      hospitalId,
      email: 'peter@patient.test',
      phoneE164: '+250788100001',
      fullName: 'Peter Patient',
    },
  });

  const login = async (email: string) =>
    asUser(ctx.app, (await loginStaff(ctx.app, email)).accessToken);
  const base = `/api/v1/hospitals/${hospitalId}`;

  /** A local date `days` from the test clock's now, e.g. tomorrow = dayFromNow(1). */
  const dayFromNow = (days: number) =>
    utcToLocalDate(new Date(ctx.clock.now().getTime() + days * 86_400_000), TZ);
  /** ISO instant of `HH:MM` local time, `days` from now. */
  const at = (days: number, hhmm: string) => {
    const [h, m] = hhmm.split(':').map(Number) as [number, number];
    return localToUtc(dayFromNow(days), h * 60 + m, TZ).toISOString();
  };

  return {
    ...fixture,
    ctx,
    hospitalId,
    doctor,
    patient,
    base,
    dayFromNow,
    at,
    admin: await login('admin@a.test'),
    reception: await login('reception@a.test'),
    doctorClient: await login('doctor@a.test'),
  };
}

export type BookingFixture = Awaited<ReturnType<typeof bookingFixture>>;

/** Hold + confirm on a patient's behalf as reception. Returns the confirmed appointment. */
export async function bookAs(f: BookingFixture, startsAt: string, patientId = f.patient.id) {
  const hold = await f.reception.post(`${f.base}/appointments/holds`, {
    doctorId: f.doctor.id,
    startsAt,
    patientId,
    channel: 'RECEPTION',
  });
  if (hold.status !== 201)
    throw new Error(`hold failed: ${hold.status} ${JSON.stringify(hold.body)}`);
  const confirmed = await f.reception.post(`${f.base}/appointments/${hold.body.id}/confirm`);
  if (confirmed.status !== 200) throw new Error(`confirm failed: ${confirmed.status}`);
  return confirmed.body as { id: string; status: string; startsAt: string };
}
