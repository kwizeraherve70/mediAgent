-- Phase 3: appointments. Generated with `prisma migrate diff`, plus hand-written constraints below.

-- btree_gist lets an exclusion constraint combine equality (doctor_id) with range overlap.
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- CreateEnum
CREATE TYPE "AppointmentStatus" AS ENUM ('HELD', 'PENDING', 'CONFIRMED', 'COMPLETED', 'NO_SHOW', 'CANCELLED');

-- CreateEnum
CREATE TYPE "BookingChannel" AS ENUM ('WEB_FORM', 'WEB_CHAT', 'WHATSAPP', 'VOICE', 'RECEPTION');

-- CreateTable
CREATE TABLE "appointments" (
    "id" UUID NOT NULL,
    "hospital_id" UUID NOT NULL,
    "doctor_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "starts_at" TIMESTAMPTZ(3) NOT NULL,
    "ends_at" TIMESTAMPTZ(3) NOT NULL,
    "status" "AppointmentStatus" NOT NULL,
    "channel" "BookingChannel" NOT NULL,
    "hold_expires_at" TIMESTAMPTZ(3),
    "idempotency_key" TEXT,
    "rescheduled_from_id" UUID,
    "cancel_reason" TEXT,
    "created_by_type" "ActorType" NOT NULL,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "appointments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "appointment_events" (
    "id" UUID NOT NULL,
    "appointment_id" UUID NOT NULL,
    "hospital_id" UUID NOT NULL,
    "from_status" "AppointmentStatus",
    "to_status" "AppointmentStatus" NOT NULL,
    "actor_type" "ActorType" NOT NULL,
    "actor_id" UUID,
    "note" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "appointment_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "appointments_rescheduled_from_id_key" ON "appointments"("rescheduled_from_id");

-- CreateIndex
CREATE INDEX "appointments_hospital_id_doctor_id_starts_at_idx" ON "appointments"("hospital_id", "doctor_id", "starts_at");

-- CreateIndex
CREATE INDEX "appointments_hospital_id_patient_id_starts_at_idx" ON "appointments"("hospital_id", "patient_id", "starts_at");

-- CreateIndex
CREATE INDEX "appointments_status_hold_expires_at_idx" ON "appointments"("status", "hold_expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "appointments_hospital_id_idempotency_key_key" ON "appointments"("hospital_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "appointment_events_appointment_id_created_at_idx" ON "appointment_events"("appointment_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "patients_id_hospital_id_key" ON "patients"("id", "hospital_id");

-- AddForeignKey
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_hospital_id_fkey" FOREIGN KEY ("hospital_id") REFERENCES "hospitals"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_doctor_id_hospital_id_fkey" FOREIGN KEY ("doctor_id", "hospital_id") REFERENCES "doctors"("id", "hospital_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_patient_id_hospital_id_fkey" FOREIGN KEY ("patient_id", "hospital_id") REFERENCES "patients"("id", "hospital_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_rescheduled_from_id_fkey" FOREIGN KEY ("rescheduled_from_id") REFERENCES "appointments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointment_events" ADD CONSTRAINT "appointment_events_appointment_id_fkey" FOREIGN KEY ("appointment_id") REFERENCES "appointments"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------
-- Hand-written constraints (Prisma can't express these)
-- ---------------------------------------------------------------------------

-- Invariant 1: PostgreSQL decides whether a booking succeeds.
-- No two active appointments (HELD, PENDING, CONFIRMED) for the same doctor may overlap.
-- Ranges are half-open [start, end), so back-to-back slots (10:00–10:30, 10:30–11:00) are allowed.
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_no_overlap"
  EXCLUDE USING gist (
    "doctor_id" WITH =,
    tstzrange("starts_at", "ends_at", '[)') WITH &&
  ) WHERE ("status" IN ('HELD', 'PENDING', 'CONFIRMED'));

ALTER TABLE "appointments" ADD CONSTRAINT "appointments_range_check" CHECK ("starts_at" < "ends_at");

-- A hold always has an expiry; nothing else does.
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_hold_expiry_check" CHECK (
  ("status" = 'HELD') = ("hold_expires_at" IS NOT NULL)
);
