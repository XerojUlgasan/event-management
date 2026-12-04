BEGIN;

-- CreateTable
CREATE TABLE "organizer_subscriptions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organizer_id" UUID NOT NULL,
    "tier_key" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'incomplete',
    "current_period_start" DATE,
    "current_period_end" DATE,
    "paymongo_subscription_id" TEXT,
    "paymongo_customer_id" TEXT,
    "paymongo_plan_id" TEXT NOT NULL,
    "livemode" BOOLEAN NOT NULL,
    "amount_centavos" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "creation_requested_at" TIMESTAMPTZ(6),
    "provider_updated_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "organizer_subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "organizer_payments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "subscription_id" UUID NOT NULL,
    "livemode" BOOLEAN NOT NULL,
    "paymongo_invoice_id" TEXT NOT NULL,
    "paymongo_payment_id" TEXT,
    "paymongo_payment_intent_id" TEXT,
    "amount_centavos" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "due_date" DATE,
    "paid_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "organizer_payments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "organizer_subscriptions_organizer_history_idx" ON "organizer_subscriptions"("organizer_id", "livemode", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "organizer_subscriptions_id_livemode_key" ON "organizer_subscriptions"("id", "livemode");

-- CreateIndex
CREATE UNIQUE INDEX "organizer_subscriptions_provider_key" ON "organizer_subscriptions"("livemode", "paymongo_subscription_id");

-- CreateIndex
CREATE UNIQUE INDEX "organizer_subscriptions_customer_key" ON "organizer_subscriptions"("livemode", "paymongo_customer_id");

-- CreateIndex
CREATE INDEX "organizer_payments_payment_intent_idx" ON "organizer_payments"("livemode", "paymongo_payment_intent_id");

-- CreateIndex
CREATE INDEX "organizer_payments_subscription_history_idx" ON "organizer_payments"("subscription_id", "due_date" DESC, "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "organizer_payments_provider_key" ON "organizer_payments"("livemode", "paymongo_invoice_id");

-- CreateIndex
CREATE INDEX "paymongo_webhook_events_resource_history_idx" ON "paymongo_webhook_events"("livemode", "resource_id", "received_at");

-- AddForeignKey
ALTER TABLE "organizer_subscriptions" ADD CONSTRAINT "organizer_subscriptions_organizer_id_fkey" FOREIGN KEY ("organizer_id") REFERENCES "organizers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "organizer_payments" ADD CONSTRAINT "organizer_payments_subscription_id_livemode_fkey" FOREIGN KEY ("subscription_id", "livemode") REFERENCES "organizer_subscriptions"("id", "livemode") ON DELETE RESTRICT ON UPDATE NO ACTION;

CREATE UNIQUE INDEX "organizer_subscriptions_open_key"
    ON "organizer_subscriptions"("organizer_id", "livemode")
    WHERE "status" NOT IN ('cancelled', 'incomplete_cancelled');

ALTER TABLE "organizer_subscriptions"
    ADD CONSTRAINT "organizer_subscriptions_status_check" CHECK ("status" IN ('incomplete', 'incomplete_cancelled', 'active', 'past_due', 'unpaid', 'cancelled')),
    ADD CONSTRAINT "organizer_subscriptions_amount_check" CHECK ("amount_centavos" > 0 AND "currency" ~ '^[A-Z]{3}$'),
    ADD CONSTRAINT "organizer_subscriptions_period_check" CHECK (
        ("current_period_start" IS NULL AND "current_period_end" IS NULL)
        OR ("current_period_start" IS NOT NULL AND "current_period_end" > "current_period_start" AND "current_period_end" IS NOT NULL)
    ),
    ADD CONSTRAINT "organizer_subscriptions_customer_check" CHECK (
        "paymongo_customer_id" IS NOT NULL OR ("paymongo_subscription_id" IS NULL AND "creation_requested_at" IS NULL)
    );

ALTER TABLE "organizer_payments"
    ADD CONSTRAINT "organizer_payments_status_check" CHECK ("status" IN ('draft', 'open', 'paid', 'void')),
    ADD CONSTRAINT "organizer_payments_amount_check" CHECK ("amount_centavos" > 0 AND "currency" ~ '^[A-Z]{3}$'),
    ADD CONSTRAINT "organizer_payments_paid_check" CHECK ("paid_at" IS NULL OR "status" = 'paid');

ALTER TABLE "organizer_subscriptions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "organizer_payments" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "organizer_subscriptions", "organizer_payments" FROM PUBLIC;
DO $$
DECLARE client_role text;
BEGIN
    FOREACH client_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = client_role) THEN
            EXECUTE format('REVOKE ALL ON TABLE public.organizer_subscriptions, public.organizer_payments FROM %I', client_role);
        END IF;
    END LOOP;
END $$;

COMMIT;
