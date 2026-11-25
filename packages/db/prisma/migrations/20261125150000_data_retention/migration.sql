
-- AlterTable
ALTER TABLE "hospitals" ADD COLUMN     "audit_retention_days" INTEGER NOT NULL DEFAULT 730,
ADD COLUMN     "chat_retention_days" INTEGER NOT NULL DEFAULT 365,
ADD COLUMN     "notification_retention_days" INTEGER NOT NULL DEFAULT 365;


-- Never less than 30 days: a typo must not wipe recent data.
ALTER TABLE "hospitals" ADD CONSTRAINT "hospitals_retention_minimum_check"
  CHECK ("chat_retention_days" >= 30 AND "notification_retention_days" >= 30 AND "audit_retention_days" >= 30);
