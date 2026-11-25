import type { Prisma, PrismaClient } from '@mediagent/db';
import { PRIVACY_NOTICE_VERSION, type ConsentChannel } from '@mediagent/shared';

type Db = PrismaClient | Prisma.TransactionClient;

/** True when the patient agreed to the privacy notice in force now. */
export const hasCurrentConsent = (p: { privacyConsentVersion: string | null }) =>
  p.privacyConsentVersion === PRIVACY_NOTICE_VERSION;

/**
 * Records that a patient agreed to the current privacy notice (Law No. 058/2021): a history row
 * as evidence, and the latest version on the patient. Repeating it for the same version adds
 * nothing.
 */
export async function recordConsent(
  db: Db,
  input: {
    hospitalId: string;
    patientId: string;
    channel: ConsentChannel;
    at: Date;
    recordedByUserId?: string | null;
  },
): Promise<boolean> {
  const changed = await db.patient.updateMany({
    where: {
      id: input.patientId,
      hospitalId: input.hospitalId,
      OR: [
        { privacyConsentVersion: null },
        { privacyConsentVersion: { not: PRIVACY_NOTICE_VERSION } },
      ],
    },
    data: { privacyConsentVersion: PRIVACY_NOTICE_VERSION, privacyConsentAt: input.at },
  });
  if (changed.count === 0) return false;
  await db.patientConsent.create({
    data: {
      hospitalId: input.hospitalId,
      patientId: input.patientId,
      version: PRIVACY_NOTICE_VERSION,
      channel: input.channel,
      recordedByUserId: input.recordedByUserId ?? null,
      createdAt: input.at,
    },
  });
  return true;
}
