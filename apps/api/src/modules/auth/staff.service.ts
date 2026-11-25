import {
  TRIAL_DAYS,
  TRIAL_PLAN,
  type SignupInput,
  type StaffProfile,
  signupSchema,
} from '@mediagent/shared';

import type { Mailer } from '@/infra/messaging';
import { addSeconds, type Clock } from '@/lib/clock';
import { randomToken, sha256 } from '@/lib/crypto';
import { isUniqueViolation } from '@/lib/db-errors';
import { AppError } from '@/lib/errors';
import { hashPassword, verifyAgainstDummy, verifyPassword } from '@/lib/password';
import type { AuditLogger } from '@/modules/audit/service';
import type { RequestMeta } from '@/types/auth';

import type { AuthRepo } from './repo';
import type { SessionService } from './session.service';
import { authTemplates } from './templates';

const RESET_TOKEN_TTL_SECONDS = 30 * 60;
const VERIFY_TOKEN_TTL_SECONDS = 24 * 60 * 60;

const invalidCredentials = () =>
  new AppError('INVALID_CREDENTIALS', 401, 'Incorrect email or password');

export function createStaffAuthService(deps: {
  repo: AuthRepo;
  sessions: SessionService;
  audit: AuditLogger;
  mailer: Mailer;
  clock: Clock;
  webUrl: string;
}) {
  const { repo, sessions, audit, mailer, clock } = deps;

  const signupConflict = async (slug: string, email: string) => {
    if (await repo.findUserByEmail(email)) {
      return new AppError(
        'EMAIL_TAKEN',
        409,
        'An account with this email already exists. Sign in instead, or use another email.',
      );
    }
    if (await repo.slugTaken(slug)) {
      return new AppError('SLUG_TAKEN', 409, 'This web address is taken. Choose another one.');
    }
    return null;
  };

  return {
    /**
     * Self-serve sign-up (Phase 12): creates the hospital on a free trial, unpublished until the
     * setup wizard's "Go live", and signs its first admin in. Their email is verified by link.
     */
    async signup(raw: SignupInput, meta: RequestMeta) {
      const input = signupSchema.parse(raw);
      const conflict = await signupConflict(input.slug, input.email);
      if (conflict) throw conflict;
      const now = clock();
      let created;
      try {
        created = await repo.createSignup({
          hospital: {
            name: input.hospitalName,
            slug: input.slug,
            defaultLocale: input.locale,
            plan: TRIAL_PLAN,
            trialEndsAt: addSeconds(now, TRIAL_DAYS * 86_400),
          },
          user: {
            email: input.email,
            fullName: input.fullName,
            passwordHash: await hashPassword(input.password),
            locale: input.locale,
          },
        });
      } catch (error) {
        // Two sign-ups racing for the same email or address.
        if (isUniqueViolation(error))
          throw (await signupConflict(input.slug, input.email)) ?? error;
        throw error;
      }
      await audit.record({
        action: 'hospital.signed_up',
        actorType: 'USER',
        actorId: created.user.id,
        hospitalId: created.hospital.id,
        entityType: 'hospital',
        entityId: created.hospital.id,
        ip: meta.ip,
      });
      await this.sendEmailVerification(created.user.id).catch(() => undefined);
      await repo.touchLastLogin(created.user.id, now);
      return {
        session: await sessions.issueForStaff(created.user, meta),
        hospitalId: created.hospital.id,
      };
    },

    async login(email: string, password: string, meta: RequestMeta) {
      const user = await repo.findUserByEmail(email);
      const valid = user?.passwordHash
        ? await verifyPassword(user.passwordHash, password)
        : await verifyAgainstDummy(password);

      if (!user || !valid || !user.isActive) {
        if (user) {
          await audit.record({
            action: 'auth.login_failed',
            actorType: 'USER',
            actorId: user.id,
            metadata: { reason: user.isActive ? 'bad_password' : 'inactive' },
            ip: meta.ip,
          });
        }
        throw invalidCredentials();
      }

      await repo.touchLastLogin(user.id, clock());
      await audit.record({
        action: 'auth.login',
        actorType: 'USER',
        actorId: user.id,
        ip: meta.ip,
      });
      return sessions.issueForStaff(user, meta);
    },

    async profile(userId: string): Promise<StaffProfile> {
      const user = await repo.findUserProfile(userId);
      if (!user || !user.isActive) throw new AppError('UNAUTHORIZED', 401, 'Account unavailable');
      return {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        locale: user.locale,
        isSuperAdmin: user.isSuperAdmin,
        emailVerified: user.emailVerifiedAt !== null,
        memberships: user.memberships.map((m) => ({
          hospitalId: m.hospital.id,
          hospitalName: m.hospital.name,
          hospitalSlug: m.hospital.slug,
          role: m.role,
        })),
      };
    },

    /** Always succeeds from the caller's view, so it can't be used to discover accounts. */
    async forgotPassword(email: string, meta: RequestMeta): Promise<void> {
      const user = await repo.findUserByEmail(email);
      if (!user || !user.isActive) return;

      const now = clock();
      const token = randomToken();
      await repo.invalidateUserTokens(user.id, 'PASSWORD_RESET', now);
      await repo.createUserToken({
        userId: user.id,
        type: 'PASSWORD_RESET',
        tokenHash: sha256(token),
        expiresAt: addSeconds(now, RESET_TOKEN_TTL_SECONDS),
      });

      const t = authTemplates(user.locale);
      const link = `${deps.webUrl}/${user.locale}/reset-password?token=${encodeURIComponent(token)}`;
      await mailer.send({ to: user.email, subject: t.resetSubject, text: t.resetText(link) });
      await audit.record({
        action: 'auth.password_reset_requested',
        actorType: 'USER',
        actorId: user.id,
        ip: meta.ip,
      });
    },

    /** Sets a new password and signs the user out everywhere. */
    async resetPassword(token: string, password: string, meta: RequestMeta): Promise<void> {
      const now = clock();
      const userId = await repo.consumeUserToken(sha256(token), 'PASSWORD_RESET', now);
      if (!userId) {
        throw new AppError('TOKEN_INVALID', 400, 'This link is invalid or has expired');
      }
      await repo.updatePassword(userId, await hashPassword(password));
      await repo.revokeAllForUser(userId, now);
      await audit.record({
        action: 'auth.password_reset',
        actorType: 'USER',
        actorId: userId,
        ip: meta.ip,
      });
    },

    /** Invited staff set their first password. Also confirms their email (the link proved access). */
    async acceptInvitation(token: string, password: string, meta: RequestMeta) {
      const now = clock();
      const userId = await repo.consumeUserToken(sha256(token), 'INVITATION', now);
      if (!userId) {
        throw new AppError('TOKEN_INVALID', 400, 'This invitation is invalid or has expired');
      }
      await repo.updatePassword(userId, await hashPassword(password));
      await repo.markEmailVerified(userId, now);
      await audit.record({
        action: 'auth.invitation_accepted',
        actorType: 'USER',
        actorId: userId,
        ip: meta.ip,
      });
      const user = await repo.findUserById(userId);
      if (!user?.isActive) throw invalidCredentials();
      return sessions.issueForStaff(user, meta);
    },

    async sendEmailVerification(userId: string): Promise<void> {
      const user = await repo.findUserById(userId);
      if (!user || !user.isActive) throw new AppError('UNAUTHORIZED', 401, 'Account unavailable');
      if (user.emailVerifiedAt) return;

      const now = clock();
      const token = randomToken();
      await repo.invalidateUserTokens(user.id, 'EMAIL_VERIFICATION', now);
      await repo.createUserToken({
        userId: user.id,
        type: 'EMAIL_VERIFICATION',
        tokenHash: sha256(token),
        expiresAt: addSeconds(now, VERIFY_TOKEN_TTL_SECONDS),
      });

      const t = authTemplates(user.locale);
      const link = `${deps.webUrl}/${user.locale}/verify-email?token=${encodeURIComponent(token)}`;
      await mailer.send({ to: user.email, subject: t.verifySubject, text: t.verifyText(link) });
    },

    async verifyEmail(token: string, meta: RequestMeta): Promise<void> {
      const now = clock();
      const userId = await repo.consumeUserToken(sha256(token), 'EMAIL_VERIFICATION', now);
      if (!userId) {
        throw new AppError('TOKEN_INVALID', 400, 'This link is invalid or has expired');
      }
      await repo.markEmailVerified(userId, now);
      await audit.record({
        action: 'auth.email_verified',
        actorType: 'USER',
        actorId: userId,
        ip: meta.ip,
      });
    },
  };
}

export type StaffAuthService = ReturnType<typeof createStaffAuthService>;
