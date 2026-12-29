BEGIN;

-- Quotes sent before this change keep their reference-only down payment.
ALTER TABLE public.booking_quotations
  ADD COLUMN down_payment_required boolean NOT NULL DEFAULT false,
  -- The organizer who opted in. Automatic confirmation is recorded in their name.
  ADD COLUMN auto_confirm_by uuid REFERENCES public.users(id) ON DELETE RESTRICT,
  ADD CONSTRAINT booking_quotations_required_down_payment_check CHECK (
    NOT down_payment_required
    OR (down_payment_minor IS NOT NULL AND expiry_days IS NOT NULL)
  ),
  ADD CONSTRAINT booking_quotations_auto_confirm_check CHECK (
    auto_confirm_by IS NULL OR down_payment_required
  );
CREATE INDEX booking_quotations_auto_confirm_by_idx
  ON public.booking_quotations (auto_confirm_by);

CREATE FUNCTION public.enforce_quotation_payment_terms() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF OLD.status <> 'draft' AND
    (NEW.down_payment_required, NEW.auto_confirm_by) IS DISTINCT FROM
    (OLD.down_payment_required, OLD.auto_confirm_by)
  THEN
    RAISE EXCEPTION 'Delivered quotation payment terms are immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER booking_quotations_payment_terms
  BEFORE UPDATE ON public.booking_quotations
  FOR EACH ROW EXECUTE FUNCTION public.enforce_quotation_payment_terms();

CREATE TYPE public.booking_payment_status AS ENUM ('pending', 'paid', 'expired', 'canceled');

CREATE TABLE public.booking_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organizer_id uuid NOT NULL,
  booking_request_id uuid NOT NULL,
  booking_quotation_id uuid NOT NULL,
  amount_minor bigint NOT NULL,
  currency public.currency_code NOT NULL,
  status public.booking_payment_status NOT NULL DEFAULT 'pending',
  -- Set on a captured payment that must not authorize its quotation.
  review_reason text,
  xendit_session_id text,
  xendit_payment_id text,
  xendit_business_id text,
  checkout_url text,
  checkout_expires_at timestamptz(6) NOT NULL,
  paid_at timestamptz(6),
  created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT booking_payments_booking_fkey FOREIGN KEY (organizer_id, booking_request_id)
    REFERENCES public.booking_requests (organizer_id, id) ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT booking_payments_quotation_fkey FOREIGN KEY (booking_request_id, booking_quotation_id)
    REFERENCES public.booking_quotations (booking_request_id, id) ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT booking_payments_booking_id_key UNIQUE (booking_request_id, id),
  CONSTRAINT booking_payments_xendit_session_id_key UNIQUE (xendit_session_id),
  CONSTRAINT booking_payments_xendit_payment_id_key UNIQUE (xendit_payment_id),
  CONSTRAINT booking_payments_amount_check CHECK (amount_minor > 0),
  CONSTRAINT booking_payments_review_reason_check CHECK (
    review_reason IS NULL OR (status = 'paid' AND review_reason IN (
      'expired', 'outdated', 'superseded', 'withdrawn', 'booking_closed', 'duplicate'
    ))
  ),
  CONSTRAINT booking_payments_paid_check CHECK (
    (status = 'paid' AND paid_at IS NOT NULL AND xendit_payment_id IS NOT NULL)
    OR (status <> 'paid' AND paid_at IS NULL AND xendit_payment_id IS NULL)
  )
);
CREATE UNIQUE INDEX booking_payments_pending_quotation_key
  ON public.booking_payments (booking_quotation_id) WHERE status = 'pending';
CREATE INDEX booking_payments_quotation_idx
  ON public.booking_payments (booking_request_id, booking_quotation_id);
CREATE INDEX booking_payments_organizer_booking_idx
  ON public.booking_payments (organizer_id, booking_request_id);

-- Receipts applied to a later quotation. The receipt itself is never rewritten.
CREATE TABLE public.booking_quotation_credits (
  booking_request_id uuid NOT NULL,
  booking_quotation_id uuid NOT NULL,
  booking_payment_id uuid NOT NULL,
  amount_minor bigint NOT NULL,
  created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT booking_quotation_credits_pkey PRIMARY KEY (booking_quotation_id, booking_payment_id),
  CONSTRAINT booking_quotation_credits_quotation_fkey FOREIGN KEY (booking_request_id, booking_quotation_id)
    REFERENCES public.booking_quotations (booking_request_id, id) ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT booking_quotation_credits_payment_fkey FOREIGN KEY (booking_request_id, booking_payment_id)
    REFERENCES public.booking_payments (booking_request_id, id) ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT booking_quotation_credits_amount_check CHECK (amount_minor > 0)
);
CREATE INDEX booking_quotation_credits_payment_idx
  ON public.booking_quotation_credits (booking_request_id, booking_payment_id);

CREATE FUNCTION public.enforce_booking_payment_history() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Booking payments cannot be deleted' USING ERRCODE = '23514';
  END IF;
  IF OLD.status = 'paid' OR
    (NEW.id, NEW.organizer_id, NEW.booking_request_id, NEW.booking_quotation_id,
     NEW.amount_minor, NEW.currency, NEW.created_at) IS DISTINCT FROM
    (OLD.id, OLD.organizer_id, OLD.booking_request_id, OLD.booking_quotation_id,
     OLD.amount_minor, OLD.currency, OLD.created_at)
  THEN
    RAISE EXCEPTION 'Booking payment history is immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER booking_payments_history
  BEFORE UPDATE OR DELETE ON public.booking_payments
  FOR EACH ROW EXECUTE FUNCTION public.enforce_booking_payment_history();

CREATE FUNCTION public.enforce_booking_quotation_credit() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Quotation credits are immutable' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (
    SELECT FROM public.booking_quotations
    WHERE id = NEW.booking_quotation_id AND status = 'draft'
  ) OR NOT EXISTS (
    SELECT FROM public.booking_payments
    WHERE id = NEW.booking_payment_id AND status = 'paid' AND amount_minor = NEW.amount_minor
  ) THEN
    RAISE EXCEPTION 'Only a paid receipt can be applied while the quotation is a draft'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER booking_quotation_credits_history
  BEFORE INSERT OR UPDATE OR DELETE ON public.booking_quotation_credits
  FOR EACH ROW EXECUTE FUNCTION public.enforce_booking_quotation_credit();

ALTER TABLE public.booking_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.booking_quotation_credits ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public.booking_payments, public.booking_quotation_credits FROM PUBLIC;
DO $$
DECLARE client_role text;
BEGIN
  FOREACH client_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = client_role) THEN
      EXECUTE format(
        'REVOKE ALL PRIVILEGES ON TABLE public.booking_payments, public.booking_quotation_credits FROM %I',
        client_role
      );
    END IF;
  END LOOP;
END $$;

COMMIT;
