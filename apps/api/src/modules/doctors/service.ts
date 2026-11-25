import type { PrismaClient } from '@mediagent/db';
import type {
  CreateDoctorInput,
  CreateTimeBlockInput,
  DoctorDto,
  TimeBlockDto,
  UpdateDoctorInput,
  WeeklyScheduleDto,
  WeeklyScheduleInput,
} from '@mediagent/shared';
import { createDoctorSchema, updateDoctorSchema } from '@mediagent/shared';

import type { Clock } from '@/lib/clock';
import { AppError } from '@/lib/errors';
import type { AuditLogger } from '@/modules/audit/service';
import { createStaffRepo } from '@/modules/staff/repo';
import type { StaffService } from '@/modules/staff/service';
import type { TenantContext } from '@/types/auth';

import { createDoctorsRepo } from './repo';

type DoctorRow = NonNullable<Awaited<ReturnType<ReturnType<typeof createDoctorsRepo>['findById']>>>;

const toDto = (d: DoctorRow): DoctorDto => ({
  id: d.id,
  userId: d.user.id,
  fullName: d.user.fullName,
  email: d.user.email,
  departmentId: d.department?.id ?? null,
  departmentName: d.department?.name ?? null,
  title: d.title,
  bio: d.bio,
  slotMinutes: d.slotMinutes,
  maxDailyBookings: d.maxDailyBookings,
  minNoticeMinutes: d.minNoticeMinutes,
  requiresApproval: d.requiresApproval,
  isBookable: d.isBookable,
  accountStatus: !d.user.isActive ? 'INACTIVE' : d.user.passwordHash ? 'ACTIVE' : 'INVITED',
});

const notFound = () => new AppError('DOCTOR_NOT_FOUND', 404, 'Doctor not found');
const forbidden = () =>
  new AppError('FORBIDDEN_ROLE', 403, 'You can only change your own schedule');

/**
 * Who may change what:
 *   profile            admin
 *   weekly schedule    admin, or the doctor themself
 *   time blocks        admin, receptionist, or the doctor themself
 */
function isAdmin(ctx: TenantContext) {
  return ctx.role === 'HOSPITAL_ADMIN' || ctx.role === 'SUPER_ADMIN';
}

export function createDoctorsService(deps: {
  prisma: PrismaClient;
  staff: StaffService;
  audit: AuditLogger;
  clock: Clock;
  /** Plan limit on doctors (Phase 12). */
  assertDoctorPlace?: (hospitalId: string) => Promise<void>;
}) {
  const { prisma, staff, audit, clock } = deps;
  const repo = createDoctorsRepo(prisma);

  const record = (ctx: TenantContext, action: string, doctorId: string, metadata?: object) =>
    audit.record({
      action,
      actorType: 'USER',
      actorId: ctx.actorId,
      hospitalId: ctx.hospitalId,
      entityType: 'doctor',
      entityId: doctorId,
      ...(metadata && { metadata: metadata as never }),
    });

  async function getRow(ctx: TenantContext, id: string) {
    const doctor = await repo.findById(ctx.hospitalId, id);
    if (!doctor) throw notFound();
    return doctor;
  }

  async function assertDepartment(ctx: TenantContext, departmentId: string | null | undefined) {
    if (departmentId && !(await repo.findActiveDepartment(ctx.hospitalId, departmentId))) {
      throw new AppError('DEPARTMENT_NOT_FOUND', 400, 'Department not found or inactive');
    }
  }

  return {
    async list(ctx: TenantContext, filter: { departmentId?: string | undefined }) {
      return (await repo.list(ctx.hospitalId, filter)).map(toDto);
    },

    async get(ctx: TenantContext, id: string): Promise<DoctorDto> {
      return toDto(await getRow(ctx, id));
    },

    /** The signed-in user's own doctor profile in this hospital, if they have one. */
    async getMine(ctx: TenantContext): Promise<DoctorDto> {
      const mine = await repo.findByUser(ctx.hospitalId, ctx.actorId);
      if (!mine) throw notFound();
      return toDto(await getRow(ctx, mine.id));
    },

    async create(ctx: TenantContext, raw: CreateDoctorInput): Promise<DoctorDto> {
      const input = createDoctorSchema.parse(raw);
      await assertDepartment(ctx, input.departmentId);
      await deps.assertDoctorPlace?.(ctx.hospitalId);

      const { doctor, notice } = await prisma.$transaction(async (tx) => {
        const member = await staff.ensureMember(
          createStaffRepo(tx),
          ctx,
          { email: input.email, fullName: input.fullName, phone: input.phone, role: 'DOCTOR' },
          { allowExistingMembership: true },
        );
        const txRepo = createDoctorsRepo(tx);
        if (await txRepo.findByUser(ctx.hospitalId, member.userId)) {
          throw new AppError('ALREADY_DOCTOR', 409, 'This person already has a doctor profile');
        }
        const created = await txRepo.create({
          hospitalId: ctx.hospitalId,
          userId: member.userId,
          departmentId: input.departmentId ?? null,
          title: input.title,
          bio: input.bio ?? null,
          slotMinutes: input.slotMinutes,
          maxDailyBookings: input.maxDailyBookings ?? null,
          minNoticeMinutes: input.minNoticeMinutes,
          requiresApproval: input.requiresApproval,
          isBookable: input.isBookable,
        });
        return { doctor: created, notice: member.notice };
      });

      await staff.deliver(ctx, notice);
      await record(ctx, 'doctor.created', doctor.id);
      return toDto(doctor);
    },

    async update(ctx: TenantContext, id: string, raw: UpdateDoctorInput): Promise<DoctorDto> {
      const input = updateDoctorSchema.parse(raw);
      await assertDepartment(ctx, input.departmentId);
      if ((await repo.update(ctx.hospitalId, id, input)).count === 0) throw notFound();
      await record(ctx, 'doctor.updated', id, { fields: Object.keys(input) });
      return toDto(await getRow(ctx, id));
    },

    async getSchedule(ctx: TenantContext, id: string): Promise<WeeklyScheduleDto> {
      await getRow(ctx, id);
      return repo.getSchedule(ctx.hospitalId, id);
    },

    async replaceSchedule(
      ctx: TenantContext,
      id: string,
      input: WeeklyScheduleInput,
    ): Promise<WeeklyScheduleDto> {
      const doctor = await getRow(ctx, id);
      if (!isAdmin(ctx) && doctor.userId !== ctx.actorId) throw forbidden();
      await prisma.$transaction((tx) =>
        createDoctorsRepo(tx).replaceSchedule(ctx.hospitalId, id, input),
      );
      await record(ctx, 'doctor.schedule_updated', id);
      return repo.getSchedule(ctx.hospitalId, id);
    },

    async listTimeBlocks(ctx: TenantContext, id: string): Promise<TimeBlockDto[]> {
      await getRow(ctx, id);
      const blocks = await repo.listTimeBlocks(ctx.hospitalId, id, clock());
      return blocks.map((b) => ({
        id: b.id,
        startsAt: b.startsAt.toISOString(),
        endsAt: b.endsAt.toISOString(),
        reason: b.reason,
      }));
    },

    async createTimeBlock(
      ctx: TenantContext,
      id: string,
      input: CreateTimeBlockInput,
    ): Promise<TimeBlockDto> {
      const doctor = await getRow(ctx, id);
      if (!isAdmin(ctx) && ctx.role !== 'RECEPTIONIST' && doctor.userId !== ctx.actorId) {
        throw forbidden();
      }
      const startsAt = new Date(input.startsAt);
      const endsAt = new Date(input.endsAt);
      // Same lock as booking, so no appointment can slip into the period while we check it.
      const block = await prisma.$transaction(async (tx) => {
        const txRepo = createDoctorsRepo(tx);
        await txRepo.lockDoctor(id);
        const conflicts = await txRepo.activeAppointmentsBetween(
          ctx.hospitalId,
          id,
          startsAt,
          endsAt,
          clock(),
        );
        if (conflicts.length > 0) {
          // Decision (Phase 3): refuse, and list the bookings to move first. Bulk rescheduling comes later.
          throw new AppError(
            'TIME_BLOCK_CONFLICT',
            409,
            `${conflicts.length} booking(s) fall in this period. Reschedule or cancel them first.`,
            {
              appointments: conflicts.map((c) => ({
                id: c.id,
                startsAt: c.startsAt.toISOString(),
              })),
            },
          );
        }
        return txRepo.createTimeBlock({
          hospitalId: ctx.hospitalId,
          doctorId: id,
          startsAt,
          endsAt,
          reason: input.reason ?? null,
          createdById: ctx.actorId,
        });
      });
      await record(ctx, 'doctor.time_block_created', id, { blockId: block.id });
      return {
        id: block.id,
        startsAt: block.startsAt.toISOString(),
        endsAt: block.endsAt.toISOString(),
        reason: block.reason,
      };
    },

    async deleteTimeBlock(ctx: TenantContext, id: string, blockId: string): Promise<void> {
      const doctor = await getRow(ctx, id);
      if (!isAdmin(ctx) && ctx.role !== 'RECEPTIONIST' && doctor.userId !== ctx.actorId) {
        throw forbidden();
      }
      if ((await repo.deleteTimeBlock(ctx.hospitalId, id, blockId)) === 0) {
        throw new AppError('TIME_BLOCK_NOT_FOUND', 404, 'Time block not found');
      }
      await record(ctx, 'doctor.time_block_deleted', id, { blockId });
    },
  };
}

export type DoctorsService = ReturnType<typeof createDoctorsService>;
