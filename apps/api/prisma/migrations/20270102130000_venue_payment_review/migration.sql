-- A verified payment can arrive after an unpaid session released its venue.
-- Keep the payment as unapplied money when another booking has taken the slot.
ALTER TABLE public.booking_payments
  DROP CONSTRAINT booking_payments_review_reason_check,
  ADD CONSTRAINT booking_payments_review_reason_check CHECK (
    review_reason IS NULL OR (status = 'paid' AND review_reason IN (
      'expired', 'outdated', 'superseded', 'withdrawn', 'booking_closed',
      'duplicate', 'venue_unavailable'
    ))
  );
