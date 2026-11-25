
-- AlterTable
ALTER TABLE "conversations" ADD COLUMN     "external_call_id" TEXT;

-- AlterTable
ALTER TABLE "hospitals" ADD COLUMN     "vapi_phone_number_id" TEXT,
ADD COLUMN     "voice_transfer_number" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "conversations_external_call_id_key" ON "conversations"("external_call_id");

-- CreateIndex
CREATE UNIQUE INDEX "hospitals_vapi_phone_number_id_key" ON "hospitals"("vapi_phone_number_id");


-- The transfer number is E.164, like every other phone column.
ALTER TABLE "hospitals" ADD CONSTRAINT "hospitals_voice_transfer_number_e164_check"
  CHECK ("voice_transfer_number" IS NULL OR "voice_transfer_number" ~ '^\+[1-9][0-9]{7,14}$');
