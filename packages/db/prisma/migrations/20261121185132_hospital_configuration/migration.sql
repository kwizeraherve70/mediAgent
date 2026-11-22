-- AlterEnum
ALTER TYPE "UserTokenType" ADD VALUE 'INVITATION';

-- CreateTable
CREATE TABLE "operating_hours" (
    "id" UUID NOT NULL,
    "hospital_id" UUID NOT NULL,
    "weekday" INTEGER NOT NULL,
    "open_minute" INTEGER NOT NULL,
    "close_minute" INTEGER NOT NULL,

    CONSTRAINT "operating_hours_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "holidays" (
    "id" UUID NOT NULL,
    "hospital_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "holidays_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "booking_policies" (
    "hospital_id" UUID NOT NULL,
    "horizon_days" INTEGER NOT NULL DEFAULT 30,
    "cancel_cutoff_minutes" INTEGER NOT NULL DEFAULT 120,
    "hold_minutes" INTEGER NOT NULL DEFAULT 5,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "booking_policies_pkey" PRIMARY KEY ("hospital_id")
);

-- CreateTable
CREATE TABLE "departments" (
    "id" UUID NOT NULL,
    "hospital_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "service_keywords" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "departments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "doctors" (
    "id" UUID NOT NULL,
    "hospital_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "department_id" UUID,
    "title" TEXT NOT NULL,
    "bio" TEXT,
    "slot_minutes" INTEGER NOT NULL DEFAULT 30,
    "max_daily_bookings" INTEGER,
    "min_notice_minutes" INTEGER NOT NULL DEFAULT 120,
    "requires_approval" BOOLEAN NOT NULL DEFAULT false,
    "is_bookable" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "doctors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "working_hours" (
    "id" UUID NOT NULL,
    "hospital_id" UUID NOT NULL,
    "doctor_id" UUID NOT NULL,
    "weekday" INTEGER NOT NULL,
    "start_minute" INTEGER NOT NULL,
    "end_minute" INTEGER NOT NULL,

    CONSTRAINT "working_hours_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "schedule_breaks" (
    "id" UUID NOT NULL,
    "hospital_id" UUID NOT NULL,
    "doctor_id" UUID NOT NULL,
    "weekday" INTEGER NOT NULL,
    "start_minute" INTEGER NOT NULL,
    "end_minute" INTEGER NOT NULL,

    CONSTRAINT "schedule_breaks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "time_blocks" (
    "id" UUID NOT NULL,
    "hospital_id" UUID NOT NULL,
    "doctor_id" UUID NOT NULL,
    "starts_at" TIMESTAMPTZ(3) NOT NULL,
    "ends_at" TIMESTAMPTZ(3) NOT NULL,
    "reason" TEXT,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "time_blocks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "operating_hours_hospital_id_weekday_key" ON "operating_hours"("hospital_id", "weekday");

-- CreateIndex
CREATE UNIQUE INDEX "holidays_hospital_id_date_key" ON "holidays"("hospital_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "departments_hospital_id_name_key" ON "departments"("hospital_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "departments_id_hospital_id_key" ON "departments"("id", "hospital_id");

-- CreateIndex
CREATE INDEX "doctors_hospital_id_department_id_idx" ON "doctors"("hospital_id", "department_id");

-- CreateIndex
CREATE UNIQUE INDEX "doctors_hospital_id_user_id_key" ON "doctors"("hospital_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "doctors_id_hospital_id_key" ON "doctors"("id", "hospital_id");

-- CreateIndex
CREATE INDEX "working_hours_doctor_id_weekday_idx" ON "working_hours"("doctor_id", "weekday");

-- CreateIndex
CREATE INDEX "schedule_breaks_doctor_id_weekday_idx" ON "schedule_breaks"("doctor_id", "weekday");

-- CreateIndex
CREATE INDEX "time_blocks_doctor_id_starts_at_idx" ON "time_blocks"("doctor_id", "starts_at");

-- AddForeignKey
ALTER TABLE "operating_hours" ADD CONSTRAINT "operating_hours_hospital_id_fkey" FOREIGN KEY ("hospital_id") REFERENCES "hospitals"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "holidays" ADD CONSTRAINT "holidays_hospital_id_fkey" FOREIGN KEY ("hospital_id") REFERENCES "hospitals"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_policies" ADD CONSTRAINT "booking_policies_hospital_id_fkey" FOREIGN KEY ("hospital_id") REFERENCES "hospitals"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "departments" ADD CONSTRAINT "departments_hospital_id_fkey" FOREIGN KEY ("hospital_id") REFERENCES "hospitals"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "doctors" ADD CONSTRAINT "doctors_hospital_id_fkey" FOREIGN KEY ("hospital_id") REFERENCES "hospitals"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "doctors" ADD CONSTRAINT "doctors_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "doctors" ADD CONSTRAINT "doctors_department_id_hospital_id_fkey" FOREIGN KEY ("department_id", "hospital_id") REFERENCES "departments"("id", "hospital_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "working_hours" ADD CONSTRAINT "working_hours_doctor_id_hospital_id_fkey" FOREIGN KEY ("doctor_id", "hospital_id") REFERENCES "doctors"("id", "hospital_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedule_breaks" ADD CONSTRAINT "schedule_breaks_doctor_id_hospital_id_fkey" FOREIGN KEY ("doctor_id", "hospital_id") REFERENCES "doctors"("id", "hospital_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "time_blocks" ADD CONSTRAINT "time_blocks_doctor_id_hospital_id_fkey" FOREIGN KEY ("doctor_id", "hospital_id") REFERENCES "doctors"("id", "hospital_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Hand-written constraints (Prisma can't express these)
-- ---------------------------------------------------------------------------

-- Weekly ranges: ISO weekday, minutes within a day, start before end.
ALTER TABLE "operating_hours" ADD CONSTRAINT "operating_hours_range_check"
  CHECK ("weekday" BETWEEN 1 AND 7 AND "open_minute" >= 0 AND "close_minute" <= 1440 AND "open_minute" < "close_minute");
ALTER TABLE "working_hours" ADD CONSTRAINT "working_hours_range_check"
  CHECK ("weekday" BETWEEN 1 AND 7 AND "start_minute" >= 0 AND "end_minute" <= 1440 AND "start_minute" < "end_minute");
ALTER TABLE "schedule_breaks" ADD CONSTRAINT "schedule_breaks_range_check"
  CHECK ("weekday" BETWEEN 1 AND 7 AND "start_minute" >= 0 AND "end_minute" <= 1440 AND "start_minute" < "end_minute");

ALTER TABLE "time_blocks" ADD CONSTRAINT "time_blocks_range_check" CHECK ("starts_at" < "ends_at");

ALTER TABLE "doctors" ADD CONSTRAINT "doctors_settings_check" CHECK (
  "slot_minutes" BETWEEN 5 AND 240 AND
  "min_notice_minutes" >= 0 AND
  ("max_daily_bookings" IS NULL OR "max_daily_bookings" > 0)
);

ALTER TABLE "booking_policies" ADD CONSTRAINT "booking_policies_bounds_check" CHECK (
  "horizon_days" BETWEEN 1 AND 365 AND
  "cancel_cutoff_minutes" >= 0 AND
  "hold_minutes" BETWEEN 1 AND 30
);
