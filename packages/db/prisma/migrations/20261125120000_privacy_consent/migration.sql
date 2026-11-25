
-- AlterTable
ALTER TABLE "conversations" ADD COLUMN     "privacy_notice_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "patients" ADD COLUMN     "privacy_consent_at" TIMESTAMPTZ(3),
ADD COLUMN     "privacy_consent_version" TEXT;

-- CreateTable
CREATE TABLE "patient_consents" (
    "id" UUID NOT NULL,
    "hospital_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "version" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "recorded_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "patient_consents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "patient_consents_hospital_id_patient_id_created_at_idx" ON "patient_consents"("hospital_id", "patient_id", "created_at");

-- AddForeignKey
ALTER TABLE "patient_consents" ADD CONSTRAINT "patient_consents_hospital_id_fkey" FOREIGN KEY ("hospital_id") REFERENCES "hospitals"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_consents" ADD CONSTRAINT "patient_consents_patient_id_hospital_id_fkey" FOREIGN KEY ("patient_id", "hospital_id") REFERENCES "patients"("id", "hospital_id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Consent is recorded on a known channel only.
ALTER TABLE "patient_consents" ADD CONSTRAINT "patient_consents_channel_check"
  CHECK ("channel" IN ('WEB', 'WHATSAPP', 'VOICE', 'RECEPTION'));


-- AlterTable
ALTER TABLE "patients" ADD COLUMN     "erased_at" TIMESTAMPTZ(3);
