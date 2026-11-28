-- Plans are priced in US dollars (the Dodo products charge USD). A payment keeps its amount in
-- the smallest unit of its own currency, so earlier franc payments stay readable as francs.

-- Before: `amount_rwf` in whole francs, plus `currency` / `provider_amount` for Dodo charges.
ALTER TABLE "payments" RENAME COLUMN "amount_rwf" TO "amount";

-- Dodo charges: keep what Dodo reported (its currency, smallest unit).
UPDATE "payments"
SET "amount" = "provider_amount"
WHERE "provider_amount" IS NOT NULL AND "currency" IS NOT NULL;

-- Everything else was recorded in francs (no minor unit, so the number is unchanged).
UPDATE "payments" SET "currency" = 'RWF' WHERE "currency" IS NULL;

ALTER TABLE "payments" ALTER COLUMN "currency" SET NOT NULL,
DROP COLUMN "provider_amount";

-- Hand-written: ISO 4217 codes are three capital letters (the amount check carries over the rename).
ALTER TABLE "payments" ADD CONSTRAINT "payments_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$');
