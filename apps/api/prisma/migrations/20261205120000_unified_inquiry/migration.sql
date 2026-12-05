ALTER TABLE public.booking_requests RENAME COLUMN storefront_request_id TO submission_key;
ALTER INDEX public.booking_requests_storefront_request_key RENAME TO booking_requests_submission_key;
ALTER TABLE public.booking_requests ADD COLUMN inquiry_details jsonb;
ALTER TABLE public.booking_requests ADD CONSTRAINT booking_requests_inquiry_details_object
  CHECK (inquiry_details IS NULL OR jsonb_typeof(inquiry_details) = 'object');
ALTER TABLE public.booking_requests DROP CONSTRAINT booking_requests_submitted_fields_check;
ALTER TABLE public.booking_requests ADD CONSTRAINT booking_requests_submitted_fields_check CHECK (
  submitted_at IS NULL OR (customer_id IS NOT NULL AND event_type IS NOT NULL
    AND (preferred_date IS NOT NULL OR (submission_key IS NOT NULL AND COALESCE(inquiry_details @> '{"dateFlexible": true}'::jsonb, false)))
    AND time_zone IS NOT NULL AND contact_name IS NOT NULL AND phone_number IS NOT NULL)
);
