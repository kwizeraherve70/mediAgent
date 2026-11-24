
-- AlterTable
ALTER TABLE "conversations" ADD COLUMN     "contact_phone" TEXT,
ADD COLUMN     "last_patient_message_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "hospitals" ADD COLUMN     "whatsapp_phone_number_id" TEXT;

-- AlterTable
ALTER TABLE "messages" ADD COLUMN     "delivery_error" TEXT,
ADD COLUMN     "external_id" TEXT;

-- AlterTable
ALTER TABLE "patients" ADD COLUMN     "whatsapp_opt_in_at" TIMESTAMPTZ(3);

-- CreateIndex
CREATE UNIQUE INDEX "hospitals_whatsapp_phone_number_id_key" ON "hospitals"("whatsapp_phone_number_id");

-- CreateIndex
CREATE UNIQUE INDEX "messages_external_id_key" ON "messages"("external_id");


-- A contact number is E.164, like every other phone column.
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_contact_phone_e164_check"
  CHECK ("contact_phone" IS NULL OR "contact_phone" ~ '^\+[1-9][0-9]{7,14}$');

-- WhatsApp conversations are keyed by the patient's number: at most one open one per hospital.
CREATE UNIQUE INDEX "conversations_open_whatsapp_contact_key"
  ON "conversations" ("hospital_id", "contact_phone")
  WHERE "channel" = 'WHATSAPP' AND "state" <> 'CLOSED';

-- Existing conversations: the last patient message so far.
UPDATE "conversations" c
SET "last_patient_message_at" = m.at
FROM (
  SELECT "conversation_id", max("created_at") AS at
  FROM "messages" WHERE "role" = 'PATIENT' GROUP BY "conversation_id"
) m
WHERE m."conversation_id" = c."id";
