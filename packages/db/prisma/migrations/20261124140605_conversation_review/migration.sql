-- AlterTable
ALTER TABLE "conversations" ADD COLUMN     "review_flag" TEXT,
ADD COLUMN     "reviewed_at" TIMESTAMPTZ(3),
ADD COLUMN     "reviewed_by_user_id" UUID;

-- AlterTable
ALTER TABLE "messages" ADD COLUMN     "event" TEXT;

-- CreateIndex
CREATE INDEX "conversations_hospital_id_review_flag_reviewed_at_idx" ON "conversations"("hospital_id", "review_flag", "reviewed_at");

-- AddForeignKey
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_reviewed_by_user_id_fkey" FOREIGN KEY ("reviewed_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- A system line in a conversation always says which event it records (the UI translates it).
ALTER TABLE "messages" ADD CONSTRAINT "messages_system_event_check"
  CHECK ("role" <> 'SYSTEM' OR "event" IS NOT NULL);
