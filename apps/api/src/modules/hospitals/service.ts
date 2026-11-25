import type {
  BookingPolicyDto,
  BookingPolicyInput,
  CreateHolidayInput,
  HolidayDto,
  HospitalDto,
  OnboardingDto,
  OperatingHoursDto,
  OperatingHoursInput,
  PublicHospitalDto,
  UpdateHospitalInput,
} from '@mediagent/shared';

import type { Clock } from '@/lib/clock';
import { AppError } from '@/lib/errors';
import { addDays, localToUtc } from '@/lib/time';
import type { AuditLogger } from '@/modules/audit/service';
import type { TenantContext } from '@/types/auth';

import type { HospitalsRepo } from './repo';

export const DEFAULT_BOOKING_POLICY: BookingPolicyDto = {
  horizonDays: 30,
  cancelCutoffMinutes: 120,
  holdMinutes: 5,
};

const notFound = () => new AppError('HOSPITAL_NOT_FOUND', 404, 'Hospital not found');

/** Postgres DATE ↔ "YYYY-MM-DD" without timezone drift. */
const toDate = (isoDate: string) => new Date(`${isoDate}T00:00:00.000Z`);
const fromDate = (date: Date) => date.toISOString().slice(0, 10);

export function createHospitalsService(deps: {
  repo: HospitalsRepo;
  audit: AuditLogger;
  clock: Clock;
  /** Plan checks (Phase 12): connecting WhatsApp or a phone line needs a plan that includes it. */
  assertChannel?: (hospitalId: string, channel: 'WHATSAPP' | 'VOICE') => Promise<void>;
}) {
  const { repo, audit } = deps;

  const record = (ctx: TenantContext, action: string, metadata?: object) =>
    audit.record({
      action,
      actorType: 'USER',
      actorId: ctx.actorId,
      hospitalId: ctx.hospitalId,
      entityType: 'hospital',
      entityId: ctx.hospitalId,
      ...(metadata && { metadata: metadata as never }),
    });

  function toDto(hospital: NonNullable<Awaited<ReturnType<HospitalsRepo['findById']>>>) {
    return {
      id: hospital.id,
      slug: hospital.slug,
      name: hospital.name,
      address: hospital.address,
      phone: hospital.phone,
      email: hospital.email,
      timezone: hospital.timezone,
      defaultLocale: hospital.defaultLocale,
      whatsappPhoneNumberId: hospital.whatsappPhoneNumberId,
      vapiPhoneNumberId: hospital.vapiPhoneNumberId,
      voiceTransferNumber: hospital.voiceTransferNumber,
      chatRetentionDays: hospital.chatRetentionDays,
      notificationRetentionDays: hospital.notificationRetentionDays,
      auditRetentionDays: hospital.auditRetentionDays,
    } satisfies HospitalDto;
  }

  return {
    async get(ctx: TenantContext): Promise<HospitalDto> {
      const hospital = await repo.findById(ctx.hospitalId);
      if (!hospital) throw notFound();
      return toDto(hospital);
    },

    async update(ctx: TenantContext, input: UpdateHospitalInput): Promise<HospitalDto> {
      if (input.whatsappPhoneNumberId) await deps.assertChannel?.(ctx.hospitalId, 'WHATSAPP');
      if (input.vapiPhoneNumberId) await deps.assertChannel?.(ctx.hospitalId, 'VOICE');
      const updated = await repo.update(ctx.hospitalId, input);
      await record(ctx, 'hospital.updated', { fields: Object.keys(input) });
      return toDto(updated);
    },

    async onboarding(ctx: TenantContext): Promise<OnboardingDto> {
      const hospital = await repo.findById(ctx.hospitalId);
      if (!hospital) throw notFound();
      const facts = await repo.onboardingFacts(ctx.hospitalId);
      return {
        published: hospital.publishedAt !== null,
        steps: {
          emailVerified: facts.verifiedAdmins > 0,
          profile: Boolean(hospital.phone && hospital.address),
          hours: facts.hours > 0,
          departments: facts.departments > 0,
          doctors: facts.doctors > 0,
          schedules: facts.scheduled > 0,
        },
      };
    },

    /** The end of the setup wizard: patients can find the hospital from now on. */
    async goLive(ctx: TenantContext): Promise<OnboardingDto> {
      const status = await this.onboarding(ctx);
      if (status.published) return status;
      const missing = Object.entries(status.steps)
        .filter(([, done]) => !done)
        .map(([step]) => step);
      if (missing.length > 0) {
        throw new AppError('NOT_READY', 409, 'Finish the setup steps first', { missing });
      }
      await repo.publish(ctx.hospitalId, deps.clock());
      await record(ctx, 'hospital.published');
      return { ...status, published: true };
    },

    async getPublic(slug: string): Promise<PublicHospitalDto> {
      const hospital = await repo.findActiveBySlug(slug);
      if (!hospital) throw notFound();
      return {
        id: hospital.id,
        slug: hospital.slug,
        name: hospital.name,
        address: hospital.address,
        phone: hospital.phone,
        timezone: hospital.timezone,
        defaultLocale: hospital.defaultLocale,
      };
    },

    async getOperatingHours(ctx: TenantContext): Promise<OperatingHoursDto> {
      const rows = await repo.listOperatingHours(ctx.hospitalId);
      return {
        days: rows.map((r) => ({
          weekday: r.weekday,
          openMinute: r.openMinute,
          closeMinute: r.closeMinute,
        })),
      };
    },

    async replaceOperatingHours(
      ctx: TenantContext,
      input: OperatingHoursInput,
    ): Promise<OperatingHoursDto> {
      await repo.replaceOperatingHours(ctx.hospitalId, input.days);
      await record(ctx, 'hospital.operating_hours_updated');
      return this.getOperatingHours(ctx);
    },

    /** Upcoming holidays (from today, UTC date). */
    async listHolidays(ctx: TenantContext): Promise<HolidayDto[]> {
      const today = toDate(fromDate(deps.clock()));
      const rows = await repo.listHolidays(ctx.hospitalId, today);
      return rows.map((h) => ({ id: h.id, date: fromDate(h.date), name: h.name }));
    },

    async createHoliday(ctx: TenantContext, input: CreateHolidayInput): Promise<HolidayDto> {
      const hospital = await repo.findById(ctx.hospitalId);
      if (!hospital) throw notFound();
      const booked = await repo.countActiveAppointmentsBetween(
        ctx.hospitalId,
        localToUtc(input.date, 0, hospital.timezone),
        localToUtc(addDays(input.date, 1), 0, hospital.timezone),
        deps.clock(),
      );
      if (booked > 0) {
        throw new AppError(
          'HOLIDAY_CONFLICT',
          409,
          `${booked} booking(s) exist on this date. Reschedule or cancel them first.`,
          { count: booked },
        );
      }
      const holiday = await repo.createHoliday(ctx.hospitalId, toDate(input.date), input.name);
      await record(ctx, 'hospital.holiday_created', { date: input.date });
      return { id: holiday.id, date: fromDate(holiday.date), name: holiday.name };
    },

    async deleteHoliday(ctx: TenantContext, holidayId: string): Promise<void> {
      if ((await repo.deleteHoliday(ctx.hospitalId, holidayId)) === 0) {
        throw new AppError('HOLIDAY_NOT_FOUND', 404, 'Holiday not found');
      }
      await record(ctx, 'hospital.holiday_deleted', { holidayId });
    },

    async getBookingPolicy(ctx: TenantContext): Promise<BookingPolicyDto> {
      const policy = await repo.findBookingPolicy(ctx.hospitalId);
      if (!policy) return DEFAULT_BOOKING_POLICY;
      return {
        horizonDays: policy.horizonDays,
        cancelCutoffMinutes: policy.cancelCutoffMinutes,
        holdMinutes: policy.holdMinutes,
      };
    },

    async updateBookingPolicy(
      ctx: TenantContext,
      input: BookingPolicyInput,
    ): Promise<BookingPolicyDto> {
      await repo.upsertBookingPolicy(ctx.hospitalId, input);
      await record(ctx, 'hospital.booking_policy_updated', input);
      return input;
    },
  };
}

export type HospitalsService = ReturnType<typeof createHospitalsService>;
