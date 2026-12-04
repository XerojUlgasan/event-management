BEGIN;

ALTER TABLE "public"."xendit_webhook_events" RENAME COLUMN "livemode" TO "environment";

ALTER TABLE "public"."xendit_webhook_events"
    ALTER COLUMN "environment" TYPE TEXT USING (CASE WHEN "environment" THEN 'LIVE' ELSE 'TEST' END),
    DROP COLUMN "paymongo_event_id";

ALTER TABLE "public"."xendit_webhook_events"
    ADD CONSTRAINT "xendit_webhook_events_environment_check" CHECK ("environment" IN ('TEST', 'LIVE'));

ALTER INDEX "public"."xendit_webhook_events_livemode_dedupe_key_key"
    RENAME TO "xendit_webhook_events_environment_dedupe_key_key";

COMMIT;
