import type {
  Locale,
  OtpPurpose,
  Prisma,
  PrismaClient,
  StaffRole,
  UserTokenType,
} from '@mediagent/db';

import { LIVE } from '@/modules/hospitals/repo';
import { recordConsent } from '@/modules/patients/consent';

/** All Prisma access for authentication. Services never call Prisma directly. */
export function createAuthRepo(prisma: PrismaClient) {
  return {
    // ---------- users ----------
    findUserByEmail: (email: string) => prisma.user.findUnique({ where: { email } }),

    findUserById: (id: string) => prisma.user.findUnique({ where: { id } }),

    slugTaken: async (slug: string) => (await prisma.hospital.count({ where: { slug } })) > 0,

    /**
     * Self-serve sign-up: a new hospital (unpublished, on a trial) and its first admin, in one
     * transaction.
     */
    createSignup: (input: {
      hospital: {
        name: string;
        slug: string;
        defaultLocale: Locale;
        plan: 'STARTER' | 'STANDARD' | 'PRO';
        trialEndsAt: Date;
      };
      user: { email: string; fullName: string; passwordHash: string; locale: Locale };
    }) =>
      prisma.$transaction(async (tx) => {
        const hospital = await tx.hospital.create({
          data: {
            ...input.hospital,
            billingExempt: false,
            publishedAt: null,
          },
        });
        const user = await tx.user.create({ data: input.user });
        await tx.membership.create({
          data: { userId: user.id, hospitalId: hospital.id, role: 'HOSPITAL_ADMIN' },
        });
        return { hospital, user };
      }),

    findUserProfile: (id: string) =>
      prisma.user.findUnique({
        where: { id },
        include: {
          memberships: {
            where: { isActive: true, hospital: { isActive: true } },
            include: { hospital: { select: { id: true, name: true, slug: true } } },
            orderBy: { createdAt: 'asc' },
          },
        },
      }),

    async findActiveMembershipRole(userId: string, hospitalId: string): Promise<StaffRole | null> {
      const membership = await prisma.membership.findFirst({
        where: {
          userId,
          hospitalId,
          isActive: true,
          user: { isActive: true },
          hospital: { isActive: true },
        },
        select: { role: true },
      });
      return membership?.role ?? null;
    },

    touchLastLogin: (userId: string, at: Date) =>
      prisma.user.update({ where: { id: userId }, data: { lastLoginAt: at } }),

    updatePassword: (userId: string, passwordHash: string) =>
      prisma.user.update({ where: { id: userId }, data: { passwordHash } }),

    markEmailVerified: (userId: string, at: Date) =>
      prisma.user.update({ where: { id: userId }, data: { emailVerifiedAt: at } }),

    // ---------- refresh tokens ----------
    createRefreshToken: (data: Prisma.RefreshTokenUncheckedCreateInput) =>
      prisma.refreshToken.create({ data }),

    findRefreshTokenByHash: (tokenHash: string) =>
      prisma.refreshToken.findUnique({ where: { tokenHash } }),

    /** Atomically revokes an active token. Returns false if another request revoked it first. */
    async claimRefreshToken(id: string, at: Date): Promise<boolean> {
      const { count } = await prisma.refreshToken.updateMany({
        where: { id, revokedAt: null },
        data: { revokedAt: at },
      });
      return count === 1;
    },

    setReplacedBy: (id: string, replacedById: string) =>
      prisma.refreshToken.update({ where: { id }, data: { replacedById } }),

    revokeFamily: (familyId: string, at: Date) =>
      prisma.refreshToken.updateMany({
        where: { familyId, revokedAt: null },
        data: { revokedAt: at },
      }),

    revokeAllForUser: (userId: string, at: Date) =>
      prisma.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: at },
      }),

    // ---------- single-use user tokens ----------
    createUserToken: (data: Prisma.UserTokenUncheckedCreateInput) =>
      prisma.userToken.create({ data }),

    invalidateUserTokens: (userId: string, type: UserTokenType, at: Date) =>
      prisma.userToken.updateMany({ where: { userId, type, usedAt: null }, data: { usedAt: at } }),

    /** Marks a valid token used and returns its user id; null if unknown, expired, used, or wrong type. */
    async consumeUserToken(
      tokenHash: string,
      type: UserTokenType,
      at: Date,
    ): Promise<string | null> {
      const token = await prisma.userToken.findUnique({ where: { tokenHash } });
      if (!token || token.type !== type || token.usedAt || token.expiresAt <= at) return null;
      const { count } = await prisma.userToken.updateMany({
        where: { id: token.id, usedAt: null },
        data: { usedAt: at },
      });
      return count === 1 ? token.userId : null;
    },

    // ---------- hospitals & patients ----------
    findActiveHospitalBySlug: (slug: string) =>
      prisma.hospital.findFirst({ where: { slug, ...LIVE } }),

    findPatientWithHospital: (patientId: string) =>
      prisma.patient.findUnique({
        where: { id: patientId },
        include: { hospital: { select: { isActive: true } } },
      }),

    findPatientByEmail: (hospitalId: string, email: string) =>
      prisma.patient.findUnique({ where: { hospitalId_email: { hospitalId, email } } }),

    recordConsent: (input: Parameters<typeof recordConsent>[1]) => recordConsent(prisma, input),

    /** Signs in to the patient record with this email (one reception may have created), or creates it. */
    upsertVerifiedPatient: (hospitalId: string, email: string, locale: Locale, at: Date) =>
      prisma.patient.upsert({
        where: { hospitalId_email: { hospitalId, email } },
        update: { emailVerifiedAt: at },
        create: { hospitalId, email, locale, emailVerifiedAt: at },
      }),

    updatePatient: (patientId: string, data: Prisma.PatientUpdateInput) =>
      prisma.patient.update({
        where: { id: patientId },
        data,
        include: { hospital: { select: { isActive: true } } },
      }),

    // ---------- one-time codes ----------
    createOtp: (data: Prisma.OtpCodeUncheckedCreateInput) => prisma.otpCode.create({ data }),

    invalidateOtps: (hospitalId: string, email: string, purpose: OtpPurpose, at: Date) =>
      prisma.otpCode.updateMany({
        where: { hospitalId, email, purpose, consumedAt: null },
        data: { consumedAt: at },
      }),

    findLatestActiveOtp: (hospitalId: string, email: string, purpose: OtpPurpose, at: Date) =>
      prisma.otpCode.findFirst({
        where: { hospitalId, email, purpose, consumedAt: null, expiresAt: { gt: at } },
        orderBy: { createdAt: 'desc' },
      }),

    incrementOtpAttempts: (id: string) =>
      prisma.otpCode.update({ where: { id }, data: { attempts: { increment: 1 } } }),

    async consumeOtp(id: string, at: Date): Promise<boolean> {
      const { count } = await prisma.otpCode.updateMany({
        where: { id, consumedAt: null },
        data: { consumedAt: at },
      });
      return count === 1;
    },
  };
}

export type AuthRepo = ReturnType<typeof createAuthRepo>;
