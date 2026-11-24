-- CreateEnum
CREATE TYPE "ConversationState" AS ENUM ('AI', 'HUMAN', 'CLOSED');

-- CreateEnum
CREATE TYPE "ConversationChannel" AS ENUM ('WEB', 'WHATSAPP', 'VOICE');

-- CreateEnum
CREATE TYPE "MessageRole" AS ENUM ('PATIENT', 'ASSISTANT', 'STAFF', 'SYSTEM');

-- CreateTable
CREATE TABLE "conversations" (
    "id" UUID NOT NULL,
    "hospital_id" UUID NOT NULL,
    "patient_id" UUID,
    "channel" "ConversationChannel" NOT NULL,
    "state" "ConversationState" NOT NULL DEFAULT 'AI',
    "locale" "Locale" NOT NULL DEFAULT 'en',
    "visitor_token_hash" TEXT,
    "assigned_user_id" UUID,
    "handoff_reason" TEXT,
    "last_message_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "conversations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "messages" (
    "id" UUID NOT NULL,
    "hospital_id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "role" "MessageRole" NOT NULL,
    "content" TEXT NOT NULL,
    "tool_calls" JSONB,
    "author_user_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "messages_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "conversations_visitor_token_hash_key" ON "conversations"("visitor_token_hash");

-- CreateIndex
CREATE INDEX "conversations_hospital_id_state_last_message_at_idx" ON "conversations"("hospital_id", "state", "last_message_at");

-- CreateIndex
CREATE INDEX "conversations_hospital_id_patient_id_idx" ON "conversations"("hospital_id", "patient_id");

-- CreateIndex
CREATE UNIQUE INDEX "conversations_id_hospital_id_key" ON "conversations"("id", "hospital_id");

-- CreateIndex
CREATE INDEX "messages_conversation_id_created_at_idx" ON "messages"("conversation_id", "created_at");

-- AddForeignKey
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_hospital_id_fkey" FOREIGN KEY ("hospital_id") REFERENCES "hospitals"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_patient_id_hospital_id_fkey" FOREIGN KEY ("patient_id", "hospital_id") REFERENCES "patients"("id", "hospital_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_assigned_user_id_fkey" FOREIGN KEY ("assigned_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messages" ADD CONSTRAINT "messages_hospital_id_fkey" FOREIGN KEY ("hospital_id") REFERENCES "hospitals"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messages" ADD CONSTRAINT "messages_conversation_id_hospital_id_fkey" FOREIGN KEY ("conversation_id", "hospital_id") REFERENCES "conversations"("id", "hospital_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messages" ADD CONSTRAINT "messages_author_user_id_fkey" FOREIGN KEY ("author_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- A message always says something (tool-only model steps are not stored here).
ALTER TABLE "messages" ADD CONSTRAINT "messages_content_not_blank_check" CHECK (btrim("content") <> '');
