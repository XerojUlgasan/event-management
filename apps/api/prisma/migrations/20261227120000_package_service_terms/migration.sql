CREATE TABLE public.package_services (
  organizer_id uuid NOT NULL,
  package_id uuid NOT NULL,
  service_id uuid NOT NULL,
  included_pax integer,
  included_minutes integer,
  allow_extra_guests boolean NOT NULL DEFAULT false,
  extra_pax_rate_minor bigint,
  allow_extra_hours boolean NOT NULL DEFAULT false,
  extra_hour_rate_minor bigint,
  sort_order integer NOT NULL DEFAULT 0,
  PRIMARY KEY (package_id, service_id),
  CONSTRAINT package_services_package_fkey FOREIGN KEY (organizer_id, package_id)
    REFERENCES public.packages (organizer_id, id) ON DELETE CASCADE,
  CONSTRAINT package_services_service_fkey FOREIGN KEY (organizer_id, service_id)
    REFERENCES public.services (organizer_id, id) ON DELETE RESTRICT,
  -- Unlike the issue's nullable AND check, reject a nonpositive value even when the other unit is NULL.
  CONSTRAINT package_services_included_check CHECK (
    (included_pax IS NULL OR included_pax > 0) AND
    (included_minutes IS NULL OR included_minutes > 0)
  ),
  CONSTRAINT package_services_guests_check CHECK (
    extra_pax_rate_minor IS NULL OR (allow_extra_guests AND extra_pax_rate_minor >= 0)
  ),
  CONSTRAINT package_services_hours_check CHECK (
    extra_hour_rate_minor IS NULL OR (allow_extra_hours AND extra_hour_rate_minor >= 0)
  )
);
CREATE INDEX package_services_service_idx ON public.package_services (organizer_id, service_id);
ALTER TABLE public.package_services ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.package_services FROM PUBLIC;
DO $$
DECLARE client_role text;
BEGIN
  FOREACH client_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = client_role) THEN
      EXECUTE format('REVOKE ALL ON public.package_services FROM %I', client_role);
    END IF;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.event_day_decision_scope(day_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT jsonb_build_object(
    'date', d.event_date,
    'start', extract(epoch FROM d.starts_at),
    'end', extract(epoch FROM d.ends_at),
    'timezone', b.time_zone,
    'guests', d.guest_count,
    'setup', d.setup,
    'notes', d.notes,
    'venue', (SELECT jsonb_build_array(venue_id, notes, excess_minutes)
      FROM public.event_days_venue WHERE event_day_id = d.id),
    'package', (SELECT jsonb_build_array(selection.package_id, selection.notes, selection.addon_quantities,
        CASE WHEN package.package_type = 'custom' THEN jsonb_build_object(
          'capacity', package.max_guests, 'contents', package.contents, 'addons', package.addons,
          'duration', package.duration_minutes, 'venue', package.venue_id,
          'venueOptional', package.venue_is_optional,
          'packageServices', (SELECT coalesce(jsonb_agg(jsonb_build_array(
            service_id, included_pax, included_minutes, allow_extra_guests,
            extra_pax_rate_minor, allow_extra_hours, extra_hour_rate_minor, sort_order
          ) ORDER BY service_id), '[]'::jsonb)
          FROM public.package_services WHERE package_id = package.id)
        ) END)
      FROM public.event_days_package selection
      JOIN public.packages package ON package.id = selection.package_id
      WHERE selection.event_day_id = d.id),
    'services', (SELECT coalesce(jsonb_agg(
        jsonb_build_array(service_id, requested_hours, requested_pax, notes)
        ORDER BY service_id), '[]'::jsonb)
      FROM public.event_days_services WHERE event_day_id = d.id)
  )
  FROM public.event_days d JOIN public.booking_requests b ON b.id = d.booking_request_id
  WHERE d.id = day_id
$$;
