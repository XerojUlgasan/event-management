BEGIN;

ALTER TABLE "event_days"
  DROP COLUMN "staff_link_nonce",
  ADD COLUMN "staff_link_token" TEXT;

CREATE UNIQUE INDEX "event_days_staff_link_token_key"
  ON "event_days"("staff_link_token");

COMMIT;
