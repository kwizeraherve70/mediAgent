import type { PrismaClient } from '@mediagent/db';

import { LIVE } from '@/modules/hospitals/repo';

/** Read-only queries behind the public booking page. Only public fields are selected. */
export function createPublicBookingRepo(prisma: PrismaClient) {
  /** A doctor is listed when bookable, their account is active, and their department (if any) is active. */
  const listedDoctor = (hospitalId: string) => ({
    hospitalId,
    isBookable: true,
    user: { isActive: true },
    OR: [{ departmentId: null }, { department: { isActive: true } }],
  });

  return {
    findHospitalIdBySlug: async (slug: string) =>
      (
        await prisma.hospital.findFirst({
          where: { slug, ...LIVE },
          select: { id: true },
        })
      )?.id ?? null,

    findHospitalBySlug: (slug: string) =>
      prisma.hospital.findFirst({
        where: { slug, ...LIVE },
        select: { id: true, name: true, timezone: true, defaultLocale: true },
      }),

    listDepartments: (hospitalId: string) =>
      prisma.department.findMany({
        where: { hospitalId, isActive: true },
        select: { id: true, name: true, description: true, serviceKeywords: true },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      }),

    listDoctors: (hospitalId: string) =>
      prisma.doctor.findMany({
        where: listedDoctor(hospitalId),
        select: {
          id: true,
          title: true,
          departmentId: true,
          slotMinutes: true,
          requiresApproval: true,
          user: { select: { fullName: true } },
        },
        orderBy: { user: { fullName: 'asc' } },
      }),

    isListedDoctor: async (hospitalId: string, doctorId: string) =>
      (await prisma.doctor.count({ where: { id: doctorId, ...listedDoctor(hospitalId) } })) > 0,
  };
}

export type PublicBookingRepo = ReturnType<typeof createPublicBookingRepo>;
