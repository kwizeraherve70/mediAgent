-- Replaces Paypack (MTN MoMo / Airtel Money push payments) with Dodo Payments card
-- subscriptions. Dodo reports the subscription and each charge by webhook; the hospital mirrors
-- the subscription, payments keep the card charges.

-- Paypack payments made before the switch (development and test data only: Paypack never went
-- live) are kept as manual records so the history stays readable.
UPDATE "payments"
SET "method" = 'MANUAL',
    "note" = COALESCE("note", 'Mobile money via Paypack (retired)')
WHERE "method" = 'PAYPACK';

-- Mobile-money rules no longer apply: a phone per payment, and one prompt waiting at a time
-- (card renewals and their retries are created by Dodo, not by a person waiting on a phone).
ALTER TABLE "payments" DROP CONSTRAINT IF EXISTS "payments_paypack_phone_check";
DROP INDEX IF EXISTS "payments_one_pending_per_hospital";

-- AlterEnum (after the phone check, which compares against the old type)
BEGIN;
CREATE TYPE "PaymentMethod_new" AS ENUM ('DODO', 'MANUAL');
ALTER TABLE "payments" ALTER COLUMN "method" TYPE "PaymentMethod_new" USING ("method"::text::"PaymentMethod_new");
ALTER TYPE "PaymentMethod" RENAME TO "PaymentMethod_old";
ALTER TYPE "PaymentMethod_new" RENAME TO "PaymentMethod";
DROP TYPE "public"."PaymentMethod_old";
COMMIT;

-- AlterTable
ALTER TABLE "hospitals" ADD COLUMN     "dodo_cancel_at_period_end" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "dodo_customer_id" TEXT,
ADD COLUMN     "dodo_next_billing_at" TIMESTAMPTZ(3),
ADD COLUMN     "dodo_subscription_id" TEXT,
ADD COLUMN     "dodo_subscription_status" TEXT,
ADD COLUMN     "dodo_synced_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "payments" DROP COLUMN "fee_rwf",
DROP COLUMN "phone",
ADD COLUMN     "card_last4" TEXT,
ADD COLUMN     "currency" TEXT,
ADD COLUMN     "provider_amount" INTEGER;

-- CreateTable
CREATE TABLE "billing_webhook_events" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "processed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "billing_webhook_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "hospitals_dodo_customer_id_key" ON "hospitals"("dodo_customer_id");

-- CreateIndex
CREATE UNIQUE INDEX "hospitals_dodo_subscription_id_key" ON "hospitals"("dodo_subscription_id");

-- Hand-written: only Dodo's subscription statuses, and a Dodo charge always names its payment.
ALTER TABLE "hospitals" ADD CONSTRAINT "hospitals_dodo_subscription_status_check"
  CHECK ("dodo_subscription_status" IS NULL OR "dodo_subscription_status" IN
    ('pending', 'active', 'on_hold', 'past_due', 'paused', 'cancelled', 'failed', 'expired'));
ALTER TABLE "payments" ADD CONSTRAINT "payments_dodo_ref_check"
  CHECK ("method" <> 'DODO' OR "provider_ref" IS NOT NULL);
