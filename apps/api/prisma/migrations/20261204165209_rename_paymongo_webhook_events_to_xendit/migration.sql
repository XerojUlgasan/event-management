BEGIN;

ALTER TABLE "public"."paymongo_webhook_events" RENAME TO "xendit_webhook_events";
ALTER TABLE "public"."xendit_webhook_events"
    RENAME CONSTRAINT "paymongo_webhook_events_pkey" TO "xendit_webhook_events_pkey";
ALTER TABLE "public"."xendit_webhook_events"
    RENAME CONSTRAINT "paymongo_webhook_events_payload_check" TO "xendit_webhook_events_payload_check";
ALTER INDEX "public"."paymongo_webhook_events_livemode_dedupe_key_key"
    RENAME TO "xendit_webhook_events_livemode_dedupe_key_key";

COMMIT;
