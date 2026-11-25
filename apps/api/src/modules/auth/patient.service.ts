import type { Locale, PatientProfile, UpdatePatientProfileInput } from '@mediagent/shared';

import type { Mailer } from '@/infra/messaging';
import { addSeconds, type Clock } from '@/lib/clock';
import { generateOtp, sha256 } from '@/lib/crypto';
import { AppError } from '@/lib/errors';
import type { AuditLogger } from '@/modules/audit/service';
import { hasCurrentConsent } from '@/modules/patients/consent';
import type { RequestMeta } from '@/types/auth';

import type { AuthRepo } from './repo';
import type { SessionService } from './session.service';
import { authTemplates } from './templates';

export const OTP_TTL_SECONDS = 5 * 60;
export const OTP_MAX_ATTEMPTS = 5;

const invalidCode = () =>
  new AppError('OTP_INVALID', 400, 'The code is incorrect or has expired. Request a new one.');

/** Codes are bound to hospital + email, so a code can't be replayed against another hospital. */
function hashOtp(hospitalId: string, email: string, code: string): string {
  return sha256(`${hospitalId}:${email}:${code}`);
}

export function createPatientAuthService(deps: {
  repo: AuthRepo;
  sessions: SessionService;
  audit: AuditLogger;
  mailer: Mailer;
  clock: Clock;
}) {
  const { repo, sessions, audit, mailer, clock } = deps;

  async function getHospital(slug: string) {
    const hospital = await repo.findActiveHospitalBySlug(slug);
    if (!hospital) throw new AppError('HOSPITAL_NOT_FOUND', 404, 'Hospital not found');
    return hospital;
  }

  return {
    async requestOtp(input: { hospitalSlug: string; email: string; locale?: Locale | undefined }) {
      const hospital = await getHospital(input.hospitalSlug);
      const now = clock();
      const code = generateOtp();

      await repo.invalidateOtps(hospital.id, input.email, 'PATIENT_LOGIN', now);
      await repo.createOtp({
        hospitalId: hospital.id,
        email: input.email,
        purpose: 'PATIENT_LOGIN',
        codeHash: hashOtp(hospital.id, input.email, code),
        expiresAt: addSeconds(now, OTP_TTL_SECONDS),
      });

      const locale = input.locale ?? hospital.defaultLocale;
      const t = authTemplates(locale);
      await mailer.send({
        to: input.email,
        subject: t.otpSubject(code, hospital.name),
        text: t.otpText(code, hospital.name),
      });
      return { expiresIn: OTP_TTL_SECONDS };
    },

    async verifyOtp(
      input: { hospitalSlug: string; email: string; code: string; acceptPrivacy?: boolean },
      meta: RequestMeta,
    ) {
      const hospital = await getHospital(input.hospitalSlug);
      const now = clock();
      const otp = await repo.findLatestActiveOtp(hospital.id, input.email, 'PATIENT_LOGIN', now);
      if (!otp || otp.attempts >= OTP_MAX_ATTEMPTS) throw invalidCode();

      if (otp.codeHash !== hashOtp(hospital.id, input.email, input.code)) {
        await repo.incrementOtpAttempts(otp.id);
        throw invalidCode();
      }
      // Consent before the code is used up, so the patient can tick the box and try again.
      const existing = await repo.findPatientByEmail(hospital.id, input.email);
      const needsConsent = !existing || !hasCurrentConsent(existing);
      if (needsConsent && !input.acceptPrivacy) {
        throw new AppError(
          'CONSENT_REQUIRED',
          400,
          'Please agree to the privacy notice to continue',
        );
      }
      if (!(await repo.consumeOtp(otp.id, now))) throw invalidCode();

      const patient = await repo.upsertVerifiedPatient(
        hospital.id,
        input.email,
        hospital.defaultLocale,
        now,
      );
      if (needsConsent) {
        await repo.recordConsent({
          hospitalId: hospital.id,
          patientId: patient.id,
          channel: 'WEB',
          at: now,
        });
      }
      await audit.record({
        action: 'auth.patient_login',
        actorType: 'PATIENT',
        actorId: patient.id,
        hospitalId: hospital.id,
        ip: meta.ip,
      });

      const session = await sessions.issueForPatient(patient, meta);
      const signedIn = (await repo.findPatientWithHospital(patient.id)) ?? patient;
      return { session, patient: toProfile(signedIn) };
    },

    /** Patients add their name (needed before a booking can be confirmed) and preferences. */
    async updateProfile(
      patientId: string,
      input: UpdatePatientProfileInput,
    ): Promise<PatientProfile> {
      const updated = await repo.updatePatient(patientId, {
        ...(input.fullName !== undefined && { fullName: input.fullName }),
        ...(input.phone !== undefined && { phoneE164: input.phone }),
        ...(input.locale !== undefined && { locale: input.locale }),
      });
      return toProfile(updated);
    },

    async profile(patientId: string): Promise<PatientProfile> {
      const patient = await repo.findPatientWithHospital(patientId);
      if (!patient || !patient.hospital.isActive) {
        throw new AppError('UNAUTHORIZED', 401, 'Account unavailable');
      }
      return toProfile(patient);
    },
  };
}

function toProfile(patient: {
  id: string;
  hospitalId: string;
  email: string | null;
  phoneE164: string | null;
  fullName: string | null;
  locale: Locale;
  privacyConsentVersion: string | null;
}): PatientProfile {
  return {
    id: patient.id,
    hospitalId: patient.hospitalId,
    // Signed-in patients always have the email they signed in with.
    email: patient.email ?? '',
    phone: patient.phoneE164,
    fullName: patient.fullName,
    locale: patient.locale,
    hasCompletedProfile: patient.fullName !== null,
    privacyConsentCurrent: hasCurrentConsent(patient),
  };
}

export type PatientAuthService = ReturnType<typeof createPatientAuthService>;
