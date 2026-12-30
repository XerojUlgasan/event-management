ALTER TABLE public.venues
  ADD COLUMN daily_booking_limit integer,
  ADD CONSTRAINT venues_daily_booking_limit_positive
    CHECK (
      daily_booking_limit IS NULL
      OR (daily_booking_limit > 0 AND daily_booking_limit <= 2147483647)
    );
