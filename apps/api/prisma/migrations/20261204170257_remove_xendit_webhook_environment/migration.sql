BEGIN;

ALTER TABLE "public"."xendit_webhook_events" DROP COLUMN "environment";

CREATE UNIQUE INDEX "xendit_webhook_events_dedupe_key_key"
    ON "public"."xendit_webhook_events" ("dedupe_key");

COMMIT;
