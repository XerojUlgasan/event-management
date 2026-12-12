BEGIN;

-- CreateEnum
CREATE TYPE "event_timeline_status" AS ENUM ('pending', 'completed');

-- CreateTable
CREATE TABLE "event_timeline_items" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "event_day_id" UUID NOT NULL,
    "activity" TEXT NOT NULL,
    "description" TEXT,
    "scheduled_at" TIMESTAMPTZ(6) NOT NULL,
    "finished_at" TIMESTAMPTZ(6),
    "status" "event_timeline_status" NOT NULL DEFAULT 'pending',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "event_timeline_items_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "event_timeline_items_finish_status_check"
      CHECK (("status" = 'completed') = ("finished_at" IS NOT NULL))
);

-- CreateTable
CREATE TABLE "event_checklist_items" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "booking_id" UUID NOT NULL,
    "task" TEXT NOT NULL,
    "notes" TEXT,
    "due_at" TIMESTAMPTZ(6),
    "is_required" BOOLEAN NOT NULL,
    "completed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "event_checklist_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "event_customer_requirements" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "booking_id" UUID NOT NULL,
    "requirement" TEXT NOT NULL,
    "description" TEXT,
    "due_at" TIMESTAMPTZ(6),
    "is_required" BOOLEAN NOT NULL,
    "received_at" TIMESTAMPTZ(6),
    "received_via" TEXT,
    "notes" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "event_customer_requirements_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "event_timeline_items_day_schedule_idx" ON "event_timeline_items"("event_day_id", "scheduled_at", "id");

-- CreateIndex
CREATE INDEX "event_checklist_items_booking_due_idx" ON "event_checklist_items"("booking_id", "due_at", "id");

-- CreateIndex
CREATE INDEX "event_customer_requirements_booking_due_idx" ON "event_customer_requirements"("booking_id", "due_at", "id");

-- AddForeignKey
ALTER TABLE "event_timeline_items" ADD CONSTRAINT "event_timeline_items_event_day_id_fkey" FOREIGN KEY ("event_day_id") REFERENCES "event_days"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "event_checklist_items" ADD CONSTRAINT "event_checklist_items_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "booking_requests"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "event_customer_requirements" ADD CONSTRAINT "event_customer_requirements_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "booking_requests"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

ALTER TABLE event_timeline_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE event_checklist_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE event_customer_requirements ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON event_timeline_items, event_checklist_items, event_customer_requirements FROM PUBLIC;
DO $$
DECLARE client_role text;
BEGIN
  FOREACH client_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = client_role) THEN
      EXECUTE format(
        'REVOKE ALL ON event_timeline_items, event_checklist_items, event_customer_requirements FROM %I',
        client_role
      );
    END IF;
  END LOOP;
END $$;

COMMIT;
