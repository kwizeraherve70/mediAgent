
-- AlterTable
ALTER TABLE "conversations" ADD COLUMN     "contact_user_id" TEXT;

-- AlterTable
ALTER TABLE "patients" ADD COLUMN     "whatsapp_user_id" TEXT;

-- CreateTable
CREATE TABLE "whatsapp_failed_statuses" (
    "external_id" TEXT NOT NULL,
    "error" TEXT NOT NULL,
    "received_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "whatsapp_failed_statuses_pkey" PRIMARY KEY ("external_id")
);

-- CreateIndex
CREATE INDEX "patients_hospital_id_whatsapp_user_id_idx" ON "patients"("hospital_id", "whatsapp_user_id");


-- A WhatsApp conversation always knows who it is with: a number or a BSUID.
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_whatsapp_contact_check"
  CHECK ("channel" <> 'WHATSAPP' OR "contact_phone" IS NOT NULL OR "contact_user_id" IS NOT NULL);

-- At most one open WhatsApp conversation per hospital and BSUID (as for numbers).
CREATE UNIQUE INDEX "conversations_open_whatsapp_user_key"
  ON "conversations" ("hospital_id", "contact_user_id")
  WHERE "channel" = 'WHATSAPP' AND "state" <> 'CLOSED' AND "contact_user_id" IS NOT NULL;

-- WhatsApp status webhooks look notifications up by the message id Meta returned.
CREATE INDEX "notifications_provider_message_id_idx" ON "notifications"("provider_message_id");
