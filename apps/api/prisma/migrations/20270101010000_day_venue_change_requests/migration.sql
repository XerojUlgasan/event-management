BEGIN;

ALTER TYPE public.event_day_change_kind ADD VALUE 'venue_change';
ALTER TYPE public.event_day_change_kind ADD VALUE 'service_change';

ALTER TABLE public.event_days
  ADD COLUMN customer_venue_name text,
  ADD COLUMN customer_venue_address text,
  ADD COLUMN customer_venue_instructions text,
  DROP CONSTRAINT event_days_venue_kind_check,
  ADD CONSTRAINT event_days_venue_kind_check CHECK (
    venue_kind IN ('none', 'included', 'separate', 'customer_provided', 'help_requested')
  ),
  ADD CONSTRAINT event_days_customer_venue_check CHECK (
    (venue_kind IS NOT DISTINCT FROM 'customer_provided'
      AND customer_venue_name IS NOT NULL AND length(btrim(customer_venue_name)) > 0
      AND customer_venue_name = btrim(customer_venue_name)
      AND customer_venue_address IS NOT NULL AND length(btrim(customer_venue_address)) > 0
      AND customer_venue_address = btrim(customer_venue_address)
      AND (customer_venue_instructions IS NULL OR
        (length(btrim(customer_venue_instructions)) > 0 AND customer_venue_instructions = btrim(customer_venue_instructions))))
    OR (venue_kind IS DISTINCT FROM 'customer_provided'
      AND customer_venue_name IS NULL AND customer_venue_address IS NULL AND customer_venue_instructions IS NULL)
  );

-- This feature targets fresh development data; existing request rows require separate migration planning.
ALTER TABLE public.event_day_change_requests
  DROP CONSTRAINT day_change_proposal_check,
  DROP COLUMN proposed_date,
  ADD COLUMN payload jsonb NOT NULL,
  ADD COLUMN requested_by uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  ADD CONSTRAINT day_change_proposal_check CHECK (
    jsonb_typeof(payload) = 'object' AND COALESCE(CASE kind::text
      WHEN 'cancel' THEN payload = '{}'::jsonb
      WHEN 'reschedule' THEN jsonb_typeof(payload->'proposedDate') = 'string'
        AND payload->>'proposedDate' ~ '^\d{4}-\d{2}-\d{2}$'
        AND payload - 'proposedDate' = '{}'::jsonb
      WHEN 'venue_change' THEN
        (payload->>'venueKind' = 'catalog' AND jsonb_typeof(payload->'venueId') = 'string'
          AND payload - ARRAY['venueKind', 'venueId', 'display'] = '{}'::jsonb)
        OR (payload->>'venueKind' = 'customer_provided'
          AND jsonb_typeof(payload->'customerVenue') = 'object'
          AND payload - ARRAY['venueKind', 'customerVenue', 'display'] = '{}'::jsonb
          AND jsonb_typeof(payload->'customerVenue'->'name') = 'string'
          AND length(btrim(payload->'customerVenue'->>'name')) > 0
          AND payload->'customerVenue'->>'name' = btrim(payload->'customerVenue'->>'name')
          AND jsonb_typeof(payload->'customerVenue'->'address') = 'string'
          AND length(btrim(payload->'customerVenue'->>'address')) > 0
          AND payload->'customerVenue'->>'address' = btrim(payload->'customerVenue'->>'address')
          AND (NOT (payload->'customerVenue' ? 'instructions')
            OR payload->'customerVenue'->'instructions' = 'null'::jsonb
            OR (jsonb_typeof(payload->'customerVenue'->'instructions') = 'string'
              AND length(btrim(payload->'customerVenue'->>'instructions')) > 0
              AND payload->'customerVenue'->>'instructions' = btrim(payload->'customerVenue'->>'instructions')))
          AND (payload->'customerVenue') - ARRAY['name', 'address', 'instructions'] = '{}'::jsonb)
      WHEN 'service_change' THEN CASE WHEN jsonb_typeof(payload->'changes') = 'array'
        THEN jsonb_array_length(payload->'changes') > 0
          AND payload - ARRAY['changes', 'display'] = '{}'::jsonb ELSE false END
      ELSE false END, false)
  );

CREATE OR REPLACE FUNCTION public.event_day_decision_scope(day_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT jsonb_build_object(
    'date', d.event_date,
    'start', extract(epoch FROM d.starts_at),
    'end', extract(epoch FROM d.ends_at),
    'timezone', b.time_zone,
    'guests', d.guest_count,
    'venueKind', d.venue_kind,
    'customerVenueName', d.customer_venue_name,
    'customerVenueAddress', d.customer_venue_address,
    'customerVenueInstructions', d.customer_venue_instructions,
    'setup', d.setup,
    'notes', d.notes,
    'venue', (SELECT jsonb_build_array(venue_id, venue_version_id, notes, excess_minutes)
      FROM public.event_days_venue WHERE event_day_id = d.id),
    'package', (SELECT jsonb_build_array(package_id, package_version_id, notes, addon_quantities)
      FROM public.event_days_package WHERE event_day_id = d.id),
    'services', (SELECT coalesce(jsonb_agg(
        jsonb_build_array(service_id, service_version_id, requested_hours, requested_pax, notes, addon_quantities)
        ORDER BY service_id), '[]'::jsonb)
      FROM public.event_days_services WHERE event_day_id = d.id)
  )
  FROM public.event_days d JOIN public.booking_requests b ON b.id = d.booking_request_id
  WHERE d.id = day_id
$$;

COMMIT;
