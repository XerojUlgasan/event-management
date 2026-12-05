ALTER TABLE public.booking_requests DROP CONSTRAINT booking_requests_submitted_fields_check;

ALTER TABLE public.booking_requests ADD CONSTRAINT booking_requests_submitted_fields_check CHECK (
  submitted_at IS NULL OR (
    customer_id IS NOT NULL
    AND event_type IS NOT NULL
    AND time_zone IS NOT NULL
    AND (preferred_date IS NOT NULL OR (
      submission_key IS NOT NULL
      AND COALESCE(inquiry_details @> '{"dateFlexible": true}'::jsonb, false)
    ))
    AND CASE
      WHEN inquiry_details IS NULL THEN contact_name IS NOT NULL AND phone_number IS NOT NULL
      ELSE COALESCE(
        jsonb_typeof(inquiry_details #> '{contact,name}') = 'string'
        AND jsonb_typeof(inquiry_details #> '{contact,phoneNumber}') = 'string',
        false
      )
    END
  )
);
