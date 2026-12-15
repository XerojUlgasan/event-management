BEGIN;

-- Keep the legacy nonce column while the previous API can still serve traffic.
ALTER TABLE "event_days"
  ADD COLUMN "staff_link_token" TEXT;

CREATE UNIQUE INDEX "event_days_staff_link_token_key"
  ON "event_days"("staff_link_token");

COMMIT;
