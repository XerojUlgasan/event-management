BEGIN;

-- CreateTable
CREATE TABLE "organizer_subscriptions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organizer_id" UUID NOT NULL,
    "plan_code" TEXT,
    "expires_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "organizer_subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "organizer_subscription_payments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "subscription_id" UUID NOT NULL,
    "plan_code" TEXT NOT NULL,
    "amount_centavos" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "xendit_session_id" TEXT,
    "xendit_payment_id" TEXT,
    "xendit_business_id" TEXT,
    "checkout_url" TEXT,
    "checkout_expires_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "paid_at" TIMESTAMPTZ(6),

    CONSTRAINT "organizer_subscription_payments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "organizer_subscription_payments_status_check" CHECK ("status" IN ('pending', 'paid', 'expired', 'canceled'))
);

-- CreateIndex
CREATE UNIQUE INDEX "organizer_subscriptions_organizer_id_key" ON "organizer_subscriptions"("organizer_id");

-- CreateIndex
CREATE UNIQUE INDEX "organizer_subscription_payments_xendit_session_id_key" ON "organizer_subscription_payments"("xendit_session_id");

-- CreateIndex
CREATE UNIQUE INDEX "organizer_subscription_payments_xendit_payment_id_key" ON "organizer_subscription_payments"("xendit_payment_id");

-- CreateIndex
CREATE INDEX "organizer_subscription_payments_subscription_id_idx" ON "organizer_subscription_payments"("subscription_id");

CREATE UNIQUE INDEX "organizer_subscription_payments_one_pending_key" ON "organizer_subscription_payments"("subscription_id") WHERE "status" = 'pending';

-- AddForeignKey
ALTER TABLE "organizer_subscriptions" ADD CONSTRAINT "organizer_subscriptions_organizer_id_fkey" FOREIGN KEY ("organizer_id") REFERENCES "organizers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "organizer_subscription_payments" ADD CONSTRAINT "organizer_subscription_payments_subscription_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "organizer_subscriptions"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

CREATE FUNCTION protect_organizer_subscription_payment_price()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  IF (NEW.plan_code, NEW.amount_centavos, NEW.currency)
    IS DISTINCT FROM (OLD.plan_code, OLD.amount_centavos, OLD.currency) THEN
    RAISE EXCEPTION 'Subscription payment price is immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER organizer_subscription_payment_price_immutable
BEFORE UPDATE OF plan_code, amount_centavos, currency
ON "organizer_subscription_payments"
FOR EACH ROW EXECUTE FUNCTION protect_organizer_subscription_payment_price();

ALTER TABLE "organizer_subscriptions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "organizer_subscription_payments" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "organizer_subscriptions", "organizer_subscription_payments" FROM PUBLIC;
DO $$
DECLARE client_role text;
BEGIN
  FOREACH client_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = client_role) THEN
      EXECUTE format('REVOKE ALL ON TABLE public.organizer_subscriptions, public.organizer_subscription_payments FROM %I', client_role);
    END IF;
  END LOOP;
END $$;

COMMIT;
