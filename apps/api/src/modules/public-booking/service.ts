import type { HospitalDirectoryDto } from '@mediagent/shared';

import { AppError } from '@/lib/errors';

import type { PublicBookingRepo } from './repo';

const hospitalNotFound = () => new AppError('HOSPITAL_NOT_FOUND', 404, 'Hospital not found');

/** Public, unauthenticated reads for a hospital's booking page, addressed by slug. */
export function createPublicBookingService(deps: { repo: PublicBookingRepo }) {
  const { repo } = deps;

  return {
    async resolveHospitalId(slug: string): Promise<string> {
      const id = await repo.findHospitalIdBySlug(slug);
      if (!id) throw hospitalNotFound();
      return id;
    },

    /** Name and time zone for the chat assistant's prompt. */
    async hospitalBySlug(slug: string) {
      const hospital = await repo.findHospitalBySlug(slug);
      if (!hospital) throw hospitalNotFound();
      return hospital;
    },

    async directory(hospitalId: string): Promise<HospitalDirectoryDto> {
      const [departments, doctors] = await Promise.all([
        repo.listDepartments(hospitalId),
        repo.listDoctors(hospitalId),
      ]);
      return {
        departments,
        doctors: doctors.map((d) => ({
          id: d.id,
          fullName: d.user.fullName,
          title: d.title,
          departmentId: d.departmentId,
          slotMinutes: d.slotMinutes,
          requiresApproval: d.requiresApproval,
        })),
      };
    },

    /** Public availability is limited to doctors the directory lists (hides unlisted ones). */
    async assertListedDoctor(hospitalId: string, doctorId: string): Promise<void> {
      if (!(await repo.isListedDoctor(hospitalId, doctorId))) {
        throw new AppError('DOCTOR_NOT_FOUND', 404, 'Doctor not found');
      }
    },
  };
}

export type PublicBookingService = ReturnType<typeof createPublicBookingService>;
