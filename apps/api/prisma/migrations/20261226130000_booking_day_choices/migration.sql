BEGIN;

-- Keep the old scope inputs stable until the new snapshots are written.
-- Take every lock at once or none, so a Planning save in progress can finish.
-- Each failed attempt rolls back to its own block and releases its locks.
DO $$
BEGIN
  FOR attempt IN 1..120 LOOP
    BEGIN
      LOCK TABLE public.event_days_package, public.event_days_venue
        IN ACCESS EXCLUSIVE MODE NOWAIT;
      -- EXCLUSIVE also waits for saves that hold day rows with FOR UPDATE.
      LOCK TABLE public.event_days IN EXCLUSIVE MODE NOWAIT;
      LOCK TABLE public.booking_requests, public.event_days_services, public.packages
        IN SHARE ROW EXCLUSIVE MODE NOWAIT;
      RETURN;
    EXCEPTION WHEN lock_not_available THEN
      PERFORM pg_sleep(0.25);
    END;
  END LOOP;

  RAISE EXCEPTION 'Booking tables stayed busy. Nothing was changed.'
    USING ERRCODE = 'lock_not_available',
      HINT = 'Run "prisma migrate resolve --rolled-back 20261226130000_booking_day_choices", then deploy again.';
END $$;

CREATE TEMP TABLE unchanged_event_day_decisions ON COMMIT DROP AS
SELECT id FROM public.event_days
WHERE decision_snapshot = public.event_day_decision_scope(id);

ALTER TABLE public.event_days_package
  ADD COLUMN addon_quantities jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD CONSTRAINT event_days_package_addon_quantities_array CHECK (jsonb_typeof(addon_quantities) = 'array');

ALTER TABLE public.event_days_venue
  ADD COLUMN excess_minutes integer NOT NULL DEFAULT 0,
  ADD CONSTRAINT event_days_venue_excess_minutes_nonnegative CHECK (excess_minutes >= 0);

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
          'venueOptional', package.venue_is_optional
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
REVOKE ALL ON FUNCTION public.event_day_decision_scope(uuid) FROM PUBLIC;
DO $$
DECLARE client_role text;
BEGIN
  FOREACH client_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = client_role) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION public.event_day_decision_scope(uuid) FROM %I', client_role);
    END IF;
  END LOOP;
END $$;

-- The schedule and decision-invalidation triggers are scoped to other columns.
UPDATE public.event_days AS day
SET decision_snapshot = public.event_day_decision_scope(day.id)
FROM unchanged_event_day_decisions AS unchanged
WHERE unchanged.id = day.id;

COMMIT;
