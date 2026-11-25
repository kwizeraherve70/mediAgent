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
  email: p.email,
  phone: p.phoneE164,
  locale: p.locale,
  hospitalPatientId: p.hospitalPatientId,
  emailVerified: p.emailVerifiedAt !== null,
  privacyConsentAt: p.privacyConsentAt?.toISOString() ?? null,
  privacyConsentVersion: p.privacyConsentVersion,
  erased: p.erasedAt !== null,
  createdAt: p.createdAt.toISOString(),
});

const notFound = () => new AppError('PATIENT_NOT_FOUND', 404, 'Patient not found');
const exists = (patientId: string) =>
  new AppError('PATIENT_EXISTS', 409, 'A patient with this email already exists', {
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
    /**
     * Who wrote on WhatsApp: the number is the identity (Meta has verified it). A new number gets
     * a patient record (name asked before booking); several records sharing the number are
     * ambiguous and go to reception.
     */
    async resolveWhatsAppSender(
      hospitalId: string,
      sender: { phone: string | null; userId: string | null },
      options: { locale: Patient['locale']; at: Date },
    ) {
      const result = await repo.resolveWhatsAppSender(hospitalId, sender, options);
      if (result.created && result.patientId) {
        await audit.record({
          action: 'patient.created_from_whatsapp',
          actorType: 'SYSTEM',
          hospitalId,
          entityType: 'patient',
          entityId: result.patientId,
        });
      }
      return result;
    },

    /**
     * A signed-in patient sets their own name (the booking assistant does this when they give it).
     * `ctx` must be a patient context; it can only change that patient's record.
     */
    async saveOwnName(ctx: TenantContext, fullName: string): Promise<string> {
      const name = fullName.trim();
      if (ctx.role !== 'PATIENT') throw new AppError('FORBIDDEN', 403, 'Patients only');
      if (name.length < 2 || name.length > 120) {
        throw new AppError('INVALID_NAME', 400, 'Give a name of 2 to 120 characters');
      }
      if (!(await repo.update(ctx.hospitalId, ctx.actorId, { fullName: name }))) throw notFound();
      await audit.record({
        action: 'patient.name_saved',
        actorType: 'PATIENT',
        actorId: ctx.actorId,
        hospitalId: ctx.hospitalId,
        entityType: 'patient',
        entityId: ctx.actorId,
      });
      return name;
    },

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
      if (input.email) {
        const existing = await repo.findByEmail(ctx.hospitalId, input.email);
        if (existing) throw exists(existing.id);
      }
      if (input.hospitalPatientId) {
        const holder = await repo.findByHospitalPatientId(ctx.hospitalId, input.hospitalPatientId);
        if (holder) throw idTaken(holder.id);
      }
      const created = await repo.create({
        hospitalId: ctx.hospitalId,
        email: input.email ?? null,
        phoneE164: input.phone ?? null,
        fullName: input.fullName,
        locale: input.locale,
        hospitalPatientId: input.hospitalPatientId ?? null,
      });
      // Reception confirmed the walk-in agreed to the privacy notice.
      await repo.recordConsent({
        hospitalId: ctx.hospitalId,
        patientId: created.id,
        channel: 'RECEPTION',
        at: new Date(),
        recordedByUserId: ctx.actorId,
      });
      await record(ctx, 'patient.created', created.id);
      return toPatientDto((await repo.findById(ctx.hospitalId, created.id)) ?? created);
    },

    async update(ctx: TenantContext, id: string, raw: UpdatePatientInput): Promise<PatientDto> {
      const input = updatePatientSchema.parse(raw);
      const current = await repo.findById(ctx.hospitalId, id);
      if (!current) throw notFound();

      const emailChanged = input.email !== undefined && input.email !== current.email;
      if (emailChanged && input.email) {
        const other = await repo.findByEmail(ctx.hospitalId, input.email);
        if (other) throw exists(other.id);
      }
      const nextEmail = input.email !== undefined ? input.email : current.email;
      const nextPhone = input.phone !== undefined ? input.phone : current.phoneE164;
      if (!nextEmail && !nextPhone) {
        throw new AppError('PATIENT_CONTACT_REQUIRED', 422, 'Give an email or a phone number');
      }
      if (input.hospitalPatientId && input.hospitalPatientId !== current.hospitalPatientId) {
        const holder = await repo.findByHospitalPatientId(ctx.hospitalId, input.hospitalPatientId);
        if (holder) throw idTaken(holder.id);
      }
      await repo.update(ctx.hospitalId, id, {
        // A new address must be proven again by signing in with it.
        ...(emailChanged && { email: input.email, emailVerifiedAt: null }),
        ...(input.phone !== undefined && { phoneE164: input.phone }),
        ...(input.fullName !== undefined && { fullName: input.fullName }),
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
