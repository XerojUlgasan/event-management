BEGIN;

ALTER TABLE public.booking_quotations
  ADD COLUMN expired_at TIMESTAMPTZ(6),
  ADD COLUMN expiration_reason TEXT;

DO $$
DECLARE lifecycle_constraint TEXT;
BEGIN
  SELECT conname INTO lifecycle_constraint
  FROM pg_constraint
  WHERE conrelid = 'public.booking_quotations'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) LIKE '%status%'
    AND pg_get_constraintdef(oid) LIKE '%sent_at%'
    AND pg_get_constraintdef(oid) LIKE '%superseded_at%';

  IF lifecycle_constraint IS NULL THEN
    RAISE EXCEPTION 'Booking quotation lifecycle constraint was not found';
  END IF;

  EXECUTE format(
    'ALTER TABLE public.booking_quotations DROP CONSTRAINT %I',
    lifecycle_constraint
  );
END $$;

ALTER TABLE public.booking_quotations
  ADD CONSTRAINT booking_quotations_status_lifecycle_check
  CHECK (
    (status = 'draft' AND sent_at IS NULL AND superseded_at IS NULL
      AND expired_at IS NULL AND expiration_reason IS NULL)
    OR (status = 'sent' AND sent_at IS NOT NULL AND superseded_at IS NULL
      AND expired_at IS NULL AND expiration_reason IS NULL)
    OR (status = 'superseded' AND sent_at IS NOT NULL
      AND superseded_at IS NOT NULL AND superseded_at >= sent_at
      AND expired_at IS NULL AND expiration_reason IS NULL)
    OR (status = 'expired' AND sent_at IS NOT NULL AND superseded_at IS NULL
      AND expired_at IS NOT NULL AND expired_at >= sent_at
      AND expiration_reason IN (
        'event_day_cancelled',
        'event_day_moved',
        'event_day_postponed'
      ))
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
    OR OLD.status IN ('superseded','expired') THEN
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
           NEW.status IN ('superseded','expired')) AND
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
    RETURN NEW;
  END IF;
  IF NEW.status IN ('superseded','expired') OR NEW.customer_response IS NOT NULL THEN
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
    OR EXISTS (
      SELECT FROM public.event_days_quotations s
      JOIN public.event_days_quotations_items i ON i.quotation_id=s.id
      WHERE s.booking_quotation_id=NEW.id
        AND i.hourly_rate_minor IS NOT NULL AND i.total_hours IS NULL
    )
  ) THEN
    RAISE EXCEPTION 'Review each active day and hourly charge before sending' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;

WITH non_quotable_days AS (
  SELECT DISTINCT ON (section.booking_quotation_id)
    section.booking_quotation_id,
    day.status,
    day.updated_at
  FROM public.event_days_quotations section
  JOIN public.event_days day ON day.id=section.event_day_id
  JOIN public.booking_quotations quote
    ON quote.id=section.booking_quotation_id
  WHERE quote.status='sent'
    AND day.status IN ('cancelled','moved','postponed')
  ORDER BY section.booking_quotation_id, day.updated_at, day.id
)
UPDATE public.booking_quotations quote
SET status='expired',
    expired_at=GREATEST(non_quotable_days.updated_at, quote.sent_at),
    expiration_reason='event_day_' || non_quotable_days.status,
    updated_at=GREATEST(
      clock_timestamp(),
      quote.updated_at + interval '1 microsecond'
    )
FROM non_quotable_days
WHERE quote.id=non_quotable_days.booking_quotation_id;

COMMIT;
