ALTER TABLE "event_checklist_items" ADD COLUMN "is_customer_visible" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "event_customer_requirements" ADD COLUMN "is_customer_visible" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "event_timeline_items" ADD COLUMN "is_customer_visible" BOOLEAN NOT NULL DEFAULT false;
