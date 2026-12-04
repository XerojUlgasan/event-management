BEGIN;

CREATE TABLE "paymongo_webhook_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "paymongo_event_id" TEXT,
    "event_type" TEXT NOT NULL,
    "livemode" BOOLEAN NOT NULL,
    "dedupe_key" TEXT NOT NULL,
    "resource_id" TEXT,
    "payload" JSONB,
    "occurred_at" TIMESTAMPTZ(6),
    "received_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMPTZ(6),

    CONSTRAINT "paymongo_webhook_events_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "paymongo_webhook_events_payload_check" CHECK (
        ("payload" IS NOT NULL AND jsonb_typeof("payload") = 'object')
        OR ("payload" IS NULL AND "processed_at" IS NOT NULL)
    )
);

CREATE UNIQUE INDEX "paymongo_webhook_events_livemode_dedupe_key_key" ON "paymongo_webhook_events"("livemode", "dedupe_key");

ALTER TABLE "paymongo_webhook_events" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "paymongo_webhook_events" FROM PUBLIC;
DO $$
DECLARE client_role text;
BEGIN
    FOREACH client_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = client_role) THEN
            EXECUTE format('REVOKE ALL ON TABLE public.paymongo_webhook_events FROM %I', client_role);
        END IF;
    END LOOP;
END $$;

COMMIT;
