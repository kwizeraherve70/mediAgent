import type { PatientModel as Patient } from '@mediagent/db';
import type {
  CreatePatientInput,
  PatientDto,
  SearchPatientsQuery,
  UpdatePatientInput,
} from '@mediagent/shared';
import {
  createPatientSchema,
  searchPatientsQuerySchema,
  updatePatientSchema,
} from '@mediagent/shared';

import { AppError } from '@/lib/errors';
import type { AuditLogger } from '@/modules/audit/service';
import type { TenantContext } from '@/types/auth';

import type { PatientsRepo } from './repo';

export const toPatientDto = (p: Patient): PatientDto => ({
  id: p.id,
  fullName: p.fullName,
  phone: p.phoneE164,
  email: p.email,
  preferredChannel: p.preferredChannel,
  locale: p.locale,
  hospitalPatientId: p.hospitalPatientId,
  phoneVerified: p.phoneVerifiedAt !== null,
  createdAt: p.createdAt.toISOString(),
});

const notFound = () => new AppError('PATIENT_NOT_FOUND', 404, 'Patient not found');
const exists = (patientId: string) =>
  new AppError('PATIENT_EXISTS', 409, 'A patient with this phone number already exists', {
    patientId,
  });

const idTaken = (patientId: string) =>
  new AppError('HOSPITAL_PATIENT_ID_TAKEN', 409, 'Another patient already has this patient ID', {
    patientId,
  });

/** Staff-side patient records: reception registers callers and walk-ins and corrects details. */
export function createPatientsService(deps: { repo: PatientsRepo; audit: AuditLogger }) {
  const { repo, audit } = deps;
  const record = (ctx: TenantContext, action: string, id: string, fields?: string[]) =>
    audit.record({
      action,
      actorType: 'USER',
      actorId: ctx.actorId,
      hospitalId: ctx.hospitalId,
      entityType: 'patient',
      entityId: id,
      ...(fields && { metadata: { fields } }),
    });

  return {
    async search(ctx: TenantContext, raw: SearchPatientsQuery): Promise<PatientDto[]> {
      const { q, limit } = searchPatientsQuerySchema.parse(raw);
      return (await repo.search(ctx.hospitalId, q || undefined, limit)).map(toPatientDto);
    },

    async get(ctx: TenantContext, id: string): Promise<PatientDto> {
      const patient = await repo.findById(ctx.hospitalId, id);
      if (!patient) throw notFound();
      return toPatientDto(patient);
    },

    async create(ctx: TenantContext, raw: CreatePatientInput): Promise<PatientDto> {
      const input = createPatientSchema.parse(raw);
      const existing = await repo.findByPhone(ctx.hospitalId, input.phone);
      if (existing) throw exists(existing.id);
      if (input.hospitalPatientId) {
        const holder = await repo.findByHospitalPatientId(ctx.hospitalId, input.hospitalPatientId);
        if (holder) throw idTaken(holder.id);
      }
      const created = await repo.create({
        hospitalId: ctx.hospitalId,
        phoneE164: input.phone,
        fullName: input.fullName,
        email: input.email ?? null,
        preferredChannel: input.preferredChannel,
        locale: input.locale,
        hospitalPatientId: input.hospitalPatientId ?? null,
      });
      await record(ctx, 'patient.created', created.id);
      return toPatientDto(created);
    },

    async update(ctx: TenantContext, id: string, raw: UpdatePatientInput): Promise<PatientDto> {
      const input = updatePatientSchema.parse(raw);
      const current = await repo.findById(ctx.hospitalId, id);
      if (!current) throw notFound();

      const phoneChanged = input.phone !== undefined && input.phone !== current.phoneE164;
      if (phoneChanged) {
        const other = await repo.findByPhone(ctx.hospitalId, input.phone as string);
        if (other) throw exists(other.id);
      }
      if (input.hospitalPatientId && input.hospitalPatientId !== current.hospitalPatientId) {
        const holder = await repo.findByHospitalPatientId(ctx.hospitalId, input.hospitalPatientId);
        if (holder) throw idTaken(holder.id);
      }
      await repo.update(ctx.hospitalId, id, {
        ...(phoneChanged && { phoneE164: input.phone, phoneVerifiedAt: null }),
        ...(input.fullName !== undefined && { fullName: input.fullName }),
        ...(input.email !== undefined && { email: input.email }),
        ...(input.preferredChannel !== undefined && { preferredChannel: input.preferredChannel }),
        ...(input.locale !== undefined && { locale: input.locale }),
        ...(input.hospitalPatientId !== undefined && {
          hospitalPatientId: input.hospitalPatientId,
        }),
      });
      await record(ctx, 'patient.updated', id, Object.keys(input));
      return this.get(ctx, id);
    },
  };
}

export type PatientsService = ReturnType<typeof createPatientsService>;
