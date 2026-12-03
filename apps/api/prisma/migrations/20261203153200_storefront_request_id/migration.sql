ALTER TABLE public.booking_requests
  ADD COLUMN storefront_request_id uuid;

CREATE UNIQUE INDEX booking_requests_storefront_request_key
  ON public.booking_requests (organizer_id, customer_id, storefront_request_id);
