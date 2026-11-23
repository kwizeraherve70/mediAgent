-- Email-only patients: patients sign in with an email code, and notifications go by email.
-- Phone becomes an optional contact field (no longer unique: families often share one phone).

-- Login codes are short-lived; codes issued to phone numbers are simply dropped.
DELETE FROM "otp_codes";
DROP INDEX "otp_codes_hospital_id_phone_e164_created_at_idx";
ALTER TABLE "otp_codes" DROP COLUMN "phone_e164",
ADD COLUMN     "email" TEXT NOT NULL;
CREATE INDEX "otp_codes_hospital_id_email_created_at_idx" ON "otp_codes"("hospital_id", "email", "created_at");

-- Phone verification no longer exists; email addresses start unverified until the patient signs in.
DROP INDEX "patients_hospital_id_phone_e164_key";
ALTER TABLE "patients" DROP COLUMN "phone_verified_at",
ADD COLUMN     "email_verified_at" TIMESTAMPTZ(3),
ALTER COLUMN "phone_e164" DROP NOT NULL,
ALTER COLUMN "preferred_channel" SET DEFAULT 'EMAIL';
UPDATE "patients" SET "preferred_channel" = 'EMAIL';

-- Emails are compared lowercase. Before the unique index, normalise them and keep only the oldest
-- record's address where two patients of one hospital share an email.
UPDATE "patients" SET "email" = NULLIF(lower(trim("email")), '') WHERE "email" IS NOT NULL;
UPDATE "patients" p SET "email" = NULL
WHERE p."email" IS NOT NULL AND EXISTS (
  SELECT 1 FROM "patients" o
  WHERE o."hospital_id" = p."hospital_id" AND o."email" = p."email"
    AND (o."created_at", o."id") < (p."created_at", p."id")
);
CREATE INDEX "patients_hospital_id_phone_e164_idx" ON "patients"("hospital_id", "phone_e164");
CREATE UNIQUE INDEX "patients_hospital_id_email_key" ON "patients"("hospital_id", "email");
ALTER TABLE "patients" ADD CONSTRAINT "patients_email_lowercase_check" CHECK ("email" = lower("email"));
