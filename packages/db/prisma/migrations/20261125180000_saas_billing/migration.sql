-- CreateEnum
CREATE TYPE "PlanTier" AS ENUM ('STARTER', 'STANDARD', 'PRO');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('PENDING', 'SUCCEEDED', 'FAILED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "PaymentMethod" AS ENUM ('PAYPACK', 'MANUAL');

-- AlterTable
ALTER TABLE "hospitals" ADD COLUMN     "billing_exempt" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "paid_until" TIMESTAMPTZ(3),
ADD COLUMN     "plan" "PlanTier" NOT NULL DEFAULT 'PRO',
ADD COLUMN     "published_at" TIMESTAMPTZ(3) DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "trial_ends_at" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "payments" (
    "id" UUID NOT NULL,
    "hospital_id" UUID NOT NULL,
    "plan" "PlanTier" NOT NULL,
    "months" INTEGER NOT NULL,
    "amount_rwf" INTEGER NOT NULL,
    "method" "PaymentMethod" NOT NULL,
    "status" "PaymentStatus" NOT NULL DEFAULT 'PENDING',
    "phone" TEXT,
    "provider_ref" TEXT,
    "network" TEXT,
    "fee_rwf" INTEGER,
    "failure_reason" TEXT,
    "note" TEXT,
    "created_by_user_id" UUID,
    "period_start" TIMESTAMPTZ(3),
    "period_end" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMPTZ(3),

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "billing_notices" (
    "hospital_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "period_end" TIMESTAMPTZ(3) NOT NULL,
    "sent_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "billing_notices_pkey" PRIMARY KEY ("hospital_id","kind","period_end")
);

-- CreateIndex
CREATE UNIQUE INDEX "payments_provider_ref_key" ON "payments"("provider_ref");

-- CreateIndex
CREATE INDEX "payments_hospital_id_created_at_idx" ON "payments"("hospital_id", "created_at");

-- CreateIndex
CREATE INDEX "payments_status_created_at_idx" ON "payments"("status", "created_at");

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_hospital_id_fkey" FOREIGN KEY ("hospital_id") REFERENCES "hospitals"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_notices" ADD CONSTRAINT "billing_notices_hospital_id_fkey" FOREIGN KEY ("hospital_id") REFERENCES "hospitals"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Hand-written: amounts and periods are positive, a provider payment has a number, and a
-- hospital has at most one mobile-money request waiting at a time.
ALTER TABLE "payments" ADD CONSTRAINT "payments_months_check" CHECK ("months" BETWEEN 1 AND 24);
ALTER TABLE "payments" ADD CONSTRAINT "payments_amount_check" CHECK ("amount_rwf" >= 0);
ALTER TABLE "payments" ADD CONSTRAINT "payments_paypack_phone_check"
  CHECK ("method" <> 'PAYPACK' OR "phone" ~ '^07[0-9]{8}$');
CREATE UNIQUE INDEX "payments_one_pending_per_hospital"
  ON "payments" ("hospital_id") WHERE "status" = 'PENDING';
ALTER TABLE "billing_notices" ADD CONSTRAINT "billing_notices_kind_check"
  CHECK ("kind" IN ('ENDING_SOON', 'GRACE', 'PAUSED'));
