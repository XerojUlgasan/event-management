BEGIN;

-- A service item or venue change requires a fresh organizer decision.
CREATE OR REPLACE FUNCTION public.event_day_decision_scope(day_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT jsonb_build_object(
    'date', d.event_date,
    'start', extract(epoch FROM d.starts_at),
    'end', extract(epoch FROM d.ends_at),
    'timezone', b.time_zone,
    'guests', d.guest_count,
    'venueKind', d.venue_kind,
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
