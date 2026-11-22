import type { PrismaClient, StaffRole } from '@mediagent/db';
import type { InviteStaffInput, StaffMemberDto, UpdateStaffInput } from '@mediagent/shared';

import type { Mailer } from '@/infra/messaging';
import { addSeconds, type Clock } from '@/lib/clock';
import { randomToken, sha256 } from '@/lib/crypto';
import { AppError } from '@/lib/errors';
import type { AuditLogger } from '@/modules/audit/service';
import type { TenantContext } from '@/types/auth';

import { createStaffRepo, type StaffRepo } from './repo';
import { staffTemplates } from './templates';

const INVITATION_TTL_SECONDS = 7 * 24 * 60 * 60;

/** What to email after the transaction commits (notifications never run inside a transaction). */
export type StaffNotice =
  | { kind: 'invitation'; userId: string; email: string; token: string }
  | { kind: 'added'; email: string }
  | { kind: 'none' };

export interface EnsureMemberResult {
  userId: string;
  notice: StaffNotice;
}

export function createStaffService(deps: {
  prisma: PrismaClient;
  audit: AuditLogger;
  mailer: Mailer;
  clock: Clock;
  webUrl: string;
}) {
  const { prisma, audit, mailer, clock } = deps;
  const repo = createStaffRepo(prisma);

  const memberNotFound = () => new AppError('STAFF_NOT_FOUND', 404, 'Staff member not found');

  /**
   * Finds or creates the user by email and gives them a membership in this hospital.
   * New users get an invitation token. Runs inside the caller's transaction.
   */
  async function ensureMember(
    txRepo: StaffRepo,
    ctx: TenantContext,
    input: { email: string; fullName: string; phone?: string | undefined; role: StaffRole },
    options: { allowExistingMembership: boolean },
  ): Promise<EnsureMemberResult> {
    const existing = await txRepo.findUserByEmail(input.email);
    if (existing) {
      const membership = await txRepo.findMember(ctx.hospitalId, existing.id);
      if (membership) {
        if (!options.allowExistingMembership) {
          throw new AppError('ALREADY_MEMBER', 409, 'This person is already on your staff');
        }
        return { userId: existing.id, notice: { kind: 'none' } };
      }
      await txRepo.createMembership(ctx.hospitalId, existing.id, input.role);
      return existing.passwordHash
        ? { userId: existing.id, notice: { kind: 'added', email: existing.email } }
        : { userId: existing.id, notice: await newInvitation(txRepo, existing) };
    }

    const user = await txRepo.createUser({
      email: input.email,
      fullName: input.fullName,
      phone: input.phone ?? null,
    });
    await txRepo.createMembership(ctx.hospitalId, user.id, input.role);
    return { userId: user.id, notice: await newInvitation(txRepo, user) };
  }

  async function newInvitation(
    txRepo: StaffRepo,
    user: { id: string; email: string },
  ): Promise<StaffNotice> {
    const now = clock();
    const token = randomToken();
    await txRepo.invalidateInvitations(user.id, now);
    await txRepo.createInvitation(user.id, sha256(token), addSeconds(now, INVITATION_TTL_SECONDS));
    return { kind: 'invitation', userId: user.id, email: user.email, token };
  }

  /** Sends the email for a notice. Called after commit. */
  async function deliver(ctx: TenantContext, notice: StaffNotice): Promise<void> {
    if (notice.kind === 'none') return;
    const hospital = await repo.findHospital(ctx.hospitalId);
    const user = await repo.findUserByEmail(notice.email);
    const locale = user?.locale ?? 'en';
    const t = staffTemplates(locale);
    if (notice.kind === 'invitation') {
      const link = `${deps.webUrl}/${locale}/accept-invitation?token=${encodeURIComponent(notice.token)}`;
      await mailer.send({
        to: notice.email,
        subject: t.inviteSubject(hospital.name),
        text: t.inviteText(hospital.name, link),
      });
    } else {
      await mailer.send({
        to: notice.email,
        subject: t.addedSubject(hospital.name),
        text: t.addedText(hospital.name, `${deps.webUrl}/${locale}/login`),
      });
    }
  }

  return {
    ensureMember,
    deliver,

    async list(ctx: TenantContext): Promise<StaffMemberDto[]> {
      const members = await repo.listMembers(ctx.hospitalId);
      return members.map((m) => ({
        userId: m.user.id,
        fullName: m.user.fullName,
        email: m.user.email,
        role: m.role,
        status:
          !m.isActive || !m.user.isActive ? 'INACTIVE' : m.user.passwordHash ? 'ACTIVE' : 'INVITED',
        hasDoctorProfile: m.user.doctorProfiles.length > 0,
      }));
    },

    async invite(ctx: TenantContext, input: InviteStaffInput): Promise<{ userId: string }> {
      const result = await prisma.$transaction((tx) =>
        ensureMember(createStaffRepo(tx), ctx, input, { allowExistingMembership: false }),
      );
      await deliver(ctx, result.notice);
      await audit.record({
        action: 'staff.invited',
        actorType: 'USER',
        actorId: ctx.actorId,
        hospitalId: ctx.hospitalId,
        entityType: 'user',
        entityId: result.userId,
        metadata: { role: input.role },
      });
      return { userId: result.userId };
    },

    async update(ctx: TenantContext, userId: string, input: UpdateStaffInput): Promise<void> {
      await prisma.$transaction(async (tx) => {
        const txRepo = createStaffRepo(tx);
        const member = await txRepo.findMember(ctx.hospitalId, userId);
        if (!member) throw memberNotFound();

        const losesAdmin =
          member.role === 'HOSPITAL_ADMIN' &&
          member.isActive &&
          ((input.role !== undefined && input.role !== 'HOSPITAL_ADMIN') ||
            input.isActive === false);
        if (losesAdmin && userId === ctx.actorId) {
          throw new AppError(
            'CANNOT_DEMOTE_SELF',
            400,
            'You cannot remove your own admin access. Ask another admin.',
          );
        }
        if (losesAdmin && (await txRepo.countActiveAdmins(ctx.hospitalId)) <= 1) {
          throw new AppError('LAST_ADMIN', 400, 'A hospital must keep at least one active admin');
        }
        await txRepo.updateMember(ctx.hospitalId, userId, input);
      });
      await audit.record({
        action: 'staff.updated',
        actorType: 'USER',
        actorId: ctx.actorId,
        hospitalId: ctx.hospitalId,
        entityType: 'user',
        entityId: userId,
        metadata: input,
      });
    },

    async resendInvitation(ctx: TenantContext, userId: string): Promise<void> {
      const member = await repo.findMember(ctx.hospitalId, userId);
      if (!member) throw memberNotFound();
      if (member.user.passwordHash) {
        throw new AppError('ALREADY_ACTIVE', 400, 'This person has already set up their account');
      }
      const notice = await prisma.$transaction((tx) =>
        newInvitation(createStaffRepo(tx), member.user),
      );
      await deliver(ctx, notice);
    },
  };
}

export type StaffService = ReturnType<typeof createStaffService>;
