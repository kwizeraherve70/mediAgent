import { Prisma, type PrismaClient } from '@mediagent/db';

import type { Clock } from '@/lib/clock';
import { AppError } from '@/lib/errors';
import type { AuditLogger } from '@/modules/audit/service';
import type { TenantContext } from '@/types/auth';

const notFound = () => new AppError('PATIENT_NOT_FOUND', 404, 'Patient not found');

/**
 * A patient's rights over their data (Law No. 058/2021): a full copy (access), and erasure.
 * Erasure anonymises the patient record (the appointment rows stay, without anyone's name, for
 * statistics) and deletes their conversations; consent records stay as evidence.
 */
export function createPatientRightsService(deps: {
  prisma: PrismaClient;
  audit: AuditLogger;
  clock: Clock;
}) {
  const { prisma, audit, clock } = deps;

  const record = (ctx: TenantContext, action: string, patientId: string) =>
    audit.record({
      action,
      actorType: 'USER',
      actorId: ctx.actorId,
      hospitalId: ctx.hospitalId,
      entityType: 'patient',
      entityId: patientId,
    });

  return {
    /** Everything held about the patient, as one JSON document. */
    async export(ctx: TenantContext, patientId: string) {
      const patient = await prisma.patient.findFirst({
        where: { id: patientId, hospitalId: ctx.hospitalId },
        select: {
          id: true,
          fullName: true,
          email: true,
          phoneE164: true,
          locale: true,
          hospitalPatientId: true,
          preferredChannel: true,
          emailVerifiedAt: true,
          whatsappOptInAt: true,
          privacyConsentVersion: true,
          privacyConsentAt: true,
          erasedAt: true,
          createdAt: true,
          hospital: { select: { name: true } },
          consents: {
            select: { version: true, channel: true, createdAt: true },
            orderBy: { createdAt: 'asc' },
          },
          appointments: {
            select: {
              startsAt: true,
              endsAt: true,
              status: true,
              channel: true,
              cancelReason: true,
              createdAt: true,
              doctor: { select: { title: true, user: { select: { fullName: true } } } },
            },
            orderBy: { startsAt: 'asc' },
          },
          notifications: {
            select: { kind: true, status: true, channel: true, sentAt: true, createdAt: true },
            orderBy: { createdAt: 'asc' },
          },
          conversations: {
            select: {
              channel: true,
              createdAt: true,
              messages: {
                select: { role: true, content: true, createdAt: true },
                orderBy: { createdAt: 'asc' },
              },
            },
            orderBy: { createdAt: 'asc' },
          },
        },
      });
      if (!patient) throw notFound();
      await record(ctx, 'patient.exported', patientId);
      const { hospital, appointments, ...rest } = patient;
      return {
        exportedAt: clock().toISOString(),
        hospital: hospital.name,
        patient: rest,
        appointments: appointments.map(({ doctor, ...a }) => ({
          ...a,
          doctor: doctor.user.fullName,
          doctorTitle: doctor.title,
        })),
      };
    },

    /**
     * Erases the patient's personal data. Refused while they have upcoming appointments: cancel
     * those first, so nobody is booked under a name that no longer exists.
     */
    async erase(ctx: TenantContext, patientId: string) {
      const now = clock();
      const patient = await prisma.patient.findFirst({
        where: { id: patientId, hospitalId: ctx.hospitalId },
        select: { id: true, email: true, erasedAt: true },
      });
      if (!patient) throw notFound();
      if (patient.erasedAt) {
        throw new AppError('PATIENT_ERASED', 409, 'This patient’s data was already erased');
      }
      const upcoming = await prisma.appointment.count({
        where: {
          hospitalId: ctx.hospitalId,
          patientId,
          status: { in: ['HELD', 'PENDING', 'CONFIRMED'] },
          endsAt: { gt: now },
        },
      });
      if (upcoming > 0) {
        throw new AppError(
          'PATIENT_HAS_UPCOMING',
          409,
          'Cancel this patient’s upcoming appointments before erasing their data',
          { upcoming },
        );
      }

      const conversations = await prisma.conversation.findMany({
        where: { hospitalId: ctx.hospitalId, patientId },
        select: { id: true },
      });
      const threads = conversations.map((c) => c.id);

      await prisma.$transaction(async (tx) => {
        if (threads.length > 0) {
          for (const table of ['checkpoint_writes', 'checkpoint_blobs', 'checkpoints']) {
            await tx.$executeRaw`DELETE FROM ${Prisma.raw(`langgraph.${table}`)} WHERE thread_id IN (${Prisma.join(threads)})`.catch(
              (error: unknown) => {
                if (!String(error).includes('does not exist')) throw error;
              },
            );
          }
          await tx.conversation.deleteMany({ where: { id: { in: threads } } });
        }
        if (patient.email) {
          await tx.otpCode.deleteMany({
            where: { hospitalId: ctx.hospitalId, email: patient.email },
          });
        }
        await tx.refreshToken.deleteMany({ where: { patientId } });
        await tx.patient.updateMany({
          where: { id: patientId, hospitalId: ctx.hospitalId },
          data: {
            fullName: null,
            email: null,
            phoneE164: null,
            dateOfBirth: null,
            hospitalPatientId: null,
            whatsappUserId: null,
            whatsappOptInAt: null,
            emailVerifiedAt: null,
            preferredChannel: 'EMAIL',
            erasedAt: now,
          },
        });
      });
      await record(ctx, 'patient.erased', patientId);
      return { erased: true, conversationsDeleted: threads.length };
    },
  };
}

export type PatientRightsService = ReturnType<typeof createPatientRightsService>;
