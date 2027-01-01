-- Preserve closed booking history; invalidate stale pending requests on open bookings.
CREATE OR REPLACE FUNCTION public.invalidate_pending_edit_day() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  UPDATE public.event_day_change_requests r
  SET status = 'outdated', decided_at = clock_timestamp(), decided_by = NULL
  FROM public.event_days d, public.booking_requests b
  WHERE d.id = NEW.id AND r.event_day_id = d.id
    AND b.id = r.booking_request_id AND b.status::text NOT IN ('cancelled', 'declined')
    AND NOT EXISTS (SELECT 1 FROM public.inquiry_workflows w
      WHERE w.booking_request_id = b.id AND w.closed_at IS NOT NULL)
    AND r.status::text = 'pending' AND r.source_day_updated_at IS DISTINCT FROM d.updated_at;
  RETURN NULL;
END $$;

-- Existing stale requests no longer occupy the one-pending-request slot.
UPDATE public.event_day_change_requests r
SET status = 'outdated', decided_at = clock_timestamp(), decided_by = NULL
FROM public.event_days d, public.booking_requests b
WHERE r.event_day_id = d.id AND b.id = r.booking_request_id
  AND b.status::text NOT IN ('cancelled', 'declined')
  AND NOT EXISTS (SELECT 1 FROM public.inquiry_workflows w
    WHERE w.booking_request_id = b.id AND w.closed_at IS NOT NULL)
  AND r.status::text = 'pending' AND r.source_day_updated_at IS DISTINCT FROM d.updated_at;
