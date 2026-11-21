import type { HospitalDto, HospitalMemberDto, PublicHospitalDto } from '@mediagent/shared';

import { AppError } from '@/lib/errors';
import type { TenantContext } from '@/types/auth';

import type { HospitalsRepo } from './repo';

const notFound = () => new AppError('HOSPITAL_NOT_FOUND', 404, 'Hospital not found');

export function createHospitalsService(repo: HospitalsRepo) {
  return {
    async get(ctx: TenantContext): Promise<HospitalDto> {
      const hospital = await repo.findById(ctx.hospitalId);
      if (!hospital) throw notFound();
      return {
        id: hospital.id,
        slug: hospital.slug,
        name: hospital.name,
        address: hospital.address,
        phone: hospital.phone,
        email: hospital.email,
        timezone: hospital.timezone,
        defaultLocale: hospital.defaultLocale,
      };
    },

    async listMembers(ctx: TenantContext): Promise<HospitalMemberDto[]> {
      const members = await repo.listMembers(ctx.hospitalId);
      return members.map((m) => ({
        userId: m.user.id,
        fullName: m.user.fullName,
        email: m.user.email,
        role: m.role,
        isActive: m.isActive && m.user.isActive,
      }));
    },

    async getPublic(slug: string): Promise<PublicHospitalDto> {
      const hospital = await repo.findActiveBySlug(slug);
      if (!hospital) throw notFound();
      return {
        slug: hospital.slug,
        name: hospital.name,
        address: hospital.address,
        phone: hospital.phone,
        timezone: hospital.timezone,
        defaultLocale: hospital.defaultLocale,
      };
    },
  };
}

export type HospitalsService = ReturnType<typeof createHospitalsService>;
