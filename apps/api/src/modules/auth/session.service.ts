import { randomUUID } from 'node:crypto';

import type { SessionSubject } from '@mediagent/db';

import type { Clock } from '@/lib/clock';
import { randomToken, sha256 } from '@/lib/crypto';
import { AppError } from '@/lib/errors';
import type { TokenSigner } from '@/lib/jwt';
import type { AuditLogger } from '@/modules/audit/service';
import type { RequestMeta } from '@/types/auth';

import type { AuthRepo } from './repo';

export interface IssuedSession {
  accessToken: string;
  expiresIn: number;
  refreshToken: string;
  refreshExpiresAt: Date;
}

type SessionOwner =
  | { subject: 'STAFF'; userId: string; isSuperAdmin: boolean }
  | { subject: 'PATIENT'; patientId: string; hospitalId: string };

const invalidRefresh = () =>
  new AppError('INVALID_REFRESH_TOKEN', 401, 'Session expired. Please sign in again.');

/**
 * Issues access + refresh tokens and rotates refresh tokens.
 * Every login starts a token family. Presenting an already-rotated token is treated as theft:
 * the whole family is revoked and the user must sign in again.
 */
export function createSessionService(deps: {
  repo: AuthRepo;
  signer: TokenSigner;
  audit: AuditLogger;
  clock: Clock;
  refreshTtlDays: number;
}) {
  const { repo, signer, audit, clock } = deps;

  async function issue(
    owner: SessionOwner,
    meta: RequestMeta,
    familyId: string = randomUUID(),
  ): Promise<IssuedSession & { refreshTokenId: string }> {
    const now = clock();
    const refreshToken = randomToken();
    const refreshExpiresAt = new Date(now.getTime() + deps.refreshTtlDays * 86_400_000);

    const record = await repo.createRefreshToken({
      tokenHash: sha256(refreshToken),
      familyId,
      subject: owner.subject,
      userId: owner.subject === 'STAFF' ? owner.userId : null,
      patientId: owner.subject === 'PATIENT' ? owner.patientId : null,
      expiresAt: refreshExpiresAt,
      userAgent: meta.userAgent?.slice(0, 512) ?? null,
      ip: meta.ip ?? null,
    });

    const { accessToken, expiresIn } = await signer.sign(
      owner.subject === 'STAFF'
        ? { typ: 'staff', sub: owner.userId, sa: owner.isSuperAdmin }
        : { typ: 'patient', sub: owner.patientId, hid: owner.hospitalId },
    );

    return { accessToken, expiresIn, refreshToken, refreshExpiresAt, refreshTokenId: record.id };
  }

  /** Re-reads the owner so a deactivated account can't keep refreshing. */
  async function loadActiveOwner(token: {
    subject: SessionSubject;
    userId: string | null;
    patientId: string | null;
  }): Promise<SessionOwner | null> {
    if (token.subject === 'STAFF' && token.userId) {
      const user = await repo.findUserById(token.userId);
      return user?.isActive
        ? { subject: 'STAFF', userId: user.id, isSuperAdmin: user.isSuperAdmin }
        : null;
    }
    if (token.subject === 'PATIENT' && token.patientId) {
      const patient = await repo.findPatientWithHospital(token.patientId);
      return patient?.hospital.isActive
        ? { subject: 'PATIENT', patientId: patient.id, hospitalId: patient.hospitalId }
        : null;
    }
    return null;
  }

  return {
    issueForStaff(user: { id: string; isSuperAdmin: boolean }, meta: RequestMeta) {
      return issue({ subject: 'STAFF', userId: user.id, isSuperAdmin: user.isSuperAdmin }, meta);
    },

    issueForPatient(patient: { id: string; hospitalId: string }, meta: RequestMeta) {
      return issue(
        { subject: 'PATIENT', patientId: patient.id, hospitalId: patient.hospitalId },
        meta,
      );
    },

    async rotate(
      rawToken: string | undefined,
      subject: SessionSubject,
      meta: RequestMeta,
    ): Promise<IssuedSession> {
      if (!rawToken) throw invalidRefresh();
      const now = clock();
      const token = await repo.findRefreshTokenByHash(sha256(rawToken));
      if (!token || token.subject !== subject) throw invalidRefresh();

      if (token.revokedAt) {
        // A rotated (or logged-out) token came back: assume it was stolen.
        await repo.revokeFamily(token.familyId, now);
        await audit.record({
          action: 'auth.refresh_reuse_detected',
          actorType: subject === 'STAFF' ? 'USER' : 'PATIENT',
          actorId: token.userId ?? token.patientId,
          entityType: 'refresh_token_family',
          entityId: token.familyId,
          ip: meta.ip,
        });
        throw invalidRefresh();
      }
      if (token.expiresAt <= now) throw invalidRefresh();

      // Lost a race with a concurrent refresh of the same token: reject without revoking the family.
      if (!(await repo.claimRefreshToken(token.id, now))) throw invalidRefresh();

      const owner = await loadActiveOwner(token);
      if (!owner) {
        await repo.revokeFamily(token.familyId, now);
        throw invalidRefresh();
      }

      const next = await issue(owner, meta, token.familyId);
      await repo.setReplacedBy(token.id, next.refreshTokenId);
      return next;
    },

    /** Logout: revokes the presented token's whole family. Unknown tokens are ignored. */
    async revoke(rawToken: string | undefined): Promise<void> {
      if (!rawToken) return;
      const token = await repo.findRefreshTokenByHash(sha256(rawToken));
      if (token) await repo.revokeFamily(token.familyId, clock());
    },
  };
}

export type SessionService = ReturnType<typeof createSessionService>;
