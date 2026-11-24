-- AlterTable
ALTER TABLE "conversations" ADD COLUMN     "turn_locked_until" TIMESTAMPTZ(3);
