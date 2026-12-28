BEGIN;

-- A sent quote is marked outdated when its event days change. The new name
-- keeps it apart from the validity window, which the app shows as "Expired".
-- Renaming the value updates existing rows and the lifecycle constraint.
ALTER TYPE public.quotation_status RENAME VALUE 'expired' TO 'outdated';

-- The day history already records what changed, so drop the stored reason.
ALTER TABLE public.booking_quotations
  DROP CONSTRAINT booking_quotations_status_lifecycle_check,
  DROP COLUMN expiration_reason,
  ADD CONSTRAINT booking_quotations_status_lifecycle_check
  CHECK (
    (status = 'draft' AND sent_at IS NULL AND superseded_at IS NULL
      AND expired_at IS NULL)
    OR (status = 'sent' AND sent_at IS NOT NULL AND superseded_at IS NULL
      AND expired_at IS NULL)
    OR (status = 'superseded' AND sent_at IS NOT NULL
      AND superseded_at IS NOT NULL AND superseded_at >= sent_at
      AND expired_at IS NULL)
    OR (status = 'outdated' AND sent_at IS NOT NULL AND superseded_at IS NULL
      AND expired_at IS NOT NULL AND expired_at >= sent_at)
  );

CREATE OR REPLACE FUNCTION public.enforce_booking_quotation_history() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'draft' THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'Delivered quotations cannot be deleted' USING ERRCODE='23514';
  END IF;
  IF NEW.previous_quotation_id IS NOT NULL AND NOT EXISTS (
    SELECT FROM public.booking_quotations
    WHERE id=NEW.previous_quotation_id AND version<NEW.version
  ) THEN RAISE EXCEPTION 'Invalid quotation predecessor' USING ERRCODE='23514'; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' THEN RAISE EXCEPTION 'Create a draft first' USING ERRCODE='23514'; END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id,NEW.version,NEW.booking_request_id) IS DISTINCT FROM
      (OLD.id,OLD.version,OLD.booking_request_id)
    OR OLD.status IN ('superseded','outdated') THEN
    RAISE EXCEPTION 'Quotation identity and history are immutable' USING ERRCODE='23514';
  END IF;
  IF OLD.status='sent' THEN
    IF NEW.status='draft' OR
      (NEW.currency,NEW.terms,NEW.previous_quotation_id,NEW.created_by,
       NEW.created_at,NEW.sent_at,NEW.expiry_days,NEW.down_payment_minor)
      IS DISTINCT FROM
      (OLD.currency,OLD.terms,OLD.previous_quotation_id,OLD.created_by,
       OLD.created_at,OLD.sent_at,OLD.expiry_days,OLD.down_payment_minor)
      OR ((OLD.customer_response IS NOT NULL OR
           NEW.status IN ('superseded','outdated')) AND
        (NEW.customer_response,NEW.responded_by,NEW.responded_at,
         NEW.response_message) IS DISTINCT FROM
        (OLD.customer_response,OLD.responded_by,OLD.responded_at,
         OLD.response_message))
      OR (NEW.withdrawn_at IS DISTINCT FROM OLD.withdrawn_at AND
        (OLD.customer_response IS DISTINCT FROM 'accepted'
         OR OLD.withdrawn_at IS NOT NULL OR NEW.status <> 'sent'
         OR EXISTS (
           SELECT FROM public.inquiry_event_briefs
           WHERE booking_request_id=OLD.booking_request_id
         )))
    THEN
      RAISE EXCEPTION 'Delivered quotation and response are immutable' USING ERRCODE='23514';
    END IF;
    IF OLD.customer_response IS NULL AND NEW.customer_response IS NOT NULL AND NOT EXISTS (
      SELECT FROM public.booking_requests
      WHERE id=NEW.booking_request_id AND customer_id=NEW.responded_by
    ) THEN RAISE EXCEPTION 'Only the customer can respond' USING ERRCODE='23514'; END IF;
    RETURN NEW;
  END IF;
  IF NEW.status IN ('superseded','outdated') OR NEW.customer_response IS NOT NULL THEN
    RAISE EXCEPTION 'A draft must be sent before a decision' USING ERRCODE='23514';
  END IF;
  IF NEW.status='sent' AND (
    NOT EXISTS (
      SELECT FROM public.event_days_quotations
      WHERE booking_quotation_id=NEW.id
    )
    OR EXISTS (
      SELECT FROM public.event_days d
      LEFT JOIN public.event_days_quotations s
        ON s.event_day_id=d.id AND s.booking_quotation_id=NEW.id
      WHERE d.booking_request_id=NEW.booking_request_id
        AND ((d.status='requested' AND s.reviewed_at IS NULL)
          OR (d.status<>'requested' AND s.id IS NOT NULL))
    )
  ) THEN RAISE EXCEPTION 'Review each active day before sending' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;

COMMIT;
