BEGIN;

ALTER TABLE public.venues ADD COLUMN max_simultaneous_events integer,
  ADD CONSTRAINT venues_max_simultaneous_events_positive
    CHECK (max_simultaneous_events IS NULL OR max_simultaneous_events > 0);

CREATE TABLE public.venue_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organizer_id uuid NOT NULL,
  booking_request_id uuid NOT NULL,
  event_day_id uuid NOT NULL,
  venue_id uuid NOT NULL,
  venue_version_id uuid NOT NULL,
  occupied_start timestamptz(6) NOT NULL,
  occupied_end timestamptz(6) NOT NULL,
  setup_minutes integer NOT NULL,
  cleanup_minutes integer NOT NULL,
  state text NOT NULL,
  hold_deadline timestamptz(6),
  booking_payment_id uuid,
  release_reason text,
  legacy_backfill boolean NOT NULL DEFAULT false,
  created_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT venue_reservations_booking_fkey FOREIGN KEY (organizer_id, booking_request_id)
    REFERENCES public.booking_requests (organizer_id, id) ON DELETE RESTRICT,
  CONSTRAINT venue_reservations_day_fkey FOREIGN KEY (event_day_id, booking_request_id)
    REFERENCES public.event_days (id, booking_request_id) ON DELETE CASCADE,
  CONSTRAINT venue_reservations_venue_version_fkey FOREIGN KEY (organizer_id, venue_id, venue_version_id)
    REFERENCES public.venue_versions (organizer_id, venue_id, id) ON DELETE RESTRICT,
  CONSTRAINT venue_reservations_payment_fkey FOREIGN KEY (booking_request_id, booking_payment_id)
    REFERENCES public.booking_payments (booking_request_id, id) ON DELETE RESTRICT,
  CONSTRAINT venue_reservations_interval_check CHECK (occupied_start < occupied_end),
  CONSTRAINT venue_reservations_buffers_check CHECK (setup_minutes >= 0 AND cleanup_minutes >= 0),
  CONSTRAINT venue_reservations_state_check CHECK (
    (state = 'held' AND hold_deadline IS NOT NULL AND booking_payment_id IS NOT NULL AND release_reason IS NULL)
    OR (state = 'secured' AND release_reason IS NULL)
    OR (state = 'released' AND release_reason IS NOT NULL AND length(trim(release_reason)) > 0)
  ),
  CONSTRAINT venue_reservations_legacy_check CHECK (NOT legacy_backfill OR state = 'secured')
);
CREATE FUNCTION public.enforce_venue_reservation_history() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF OLD.hold_deadline IS NOT NULL AND NEW.hold_deadline IS DISTINCT FROM OLD.hold_deadline THEN
    RAISE EXCEPTION 'A reservation hold deadline cannot change' USING ERRCODE = '23514';
  END IF;
  IF OLD.state = 'released' AND (NEW.state <> 'released' OR NEW.release_reason IS DISTINCT FROM OLD.release_reason) THEN
    RAISE EXCEPTION 'A released reservation cannot be reopened or have its reason changed' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.enforce_venue_reservation_history() FROM PUBLIC;
CREATE TRIGGER venue_reservations_history BEFORE UPDATE ON public.venue_reservations
  FOR EACH ROW EXECUTE FUNCTION public.enforce_venue_reservation_history();
CREATE UNIQUE INDEX venue_reservations_active_day_venue_key
  ON public.venue_reservations (event_day_id, venue_id) WHERE state IN ('held', 'secured');
CREATE INDEX venue_reservations_organizer_venue_idx
  ON public.venue_reservations (organizer_id, venue_id) WHERE state IN ('held', 'secured');
CREATE INDEX venue_reservations_interval_idx
  ON public.venue_reservations USING gist (tstzrange(occupied_start, occupied_end, '[)'))
  WHERE state IN ('held', 'secured');
ALTER TABLE public.venue_reservations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.venue_reservations FROM PUBLIC;
DO $$
DECLARE client_role text;
BEGIN
  FOREACH client_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = client_role) THEN
      EXECUTE format('REVOKE ALL ON public.venue_reservations FROM %I', client_role);
    END IF;
  END LOOP;
END $$;

-- Reconcile only migration-owned rows. Run with securing and planning writes paused,
-- before reservation enforcement is enabled; never rerun after switch-on.
CREATE FUNCTION public.backfill_venue_reservations() RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  LOCK TABLE public.booking_requests, public.event_days, public.event_days_venue,
    public.venue_versions, public.booking_payments IN SHARE MODE;
  LOCK TABLE public.venue_reservations IN EXCLUSIVE MODE;

  DELETE FROM public.venue_reservations r
  WHERE r.legacy_backfill AND NOT EXISTS (
    SELECT FROM public.event_days d
    JOIN public.event_days_venue dv ON dv.event_day_id = d.id
    WHERE d.id = r.event_day_id AND dv.venue_id = r.venue_id
      AND d.starts_at IS NOT NULL AND d.ends_at IS NOT NULL
      AND (d.status = 'scheduled' OR (d.status = 'requested' AND EXISTS (
        SELECT FROM public.booking_payments p
        WHERE p.booking_request_id = d.booking_request_id AND p.status = 'paid'
      )))
  );

  INSERT INTO public.venue_reservations (
    organizer_id, booking_request_id, event_day_id, venue_id, venue_version_id,
    occupied_start, occupied_end, setup_minutes, cleanup_minutes, state, legacy_backfill
  )
  SELECT b.organizer_id, b.id, d.id, dv.venue_id, dv.venue_version_id,
    d.starts_at - make_interval(mins => COALESCE(v.setup_minutes, 0)),
    d.ends_at + make_interval(mins => COALESCE(v.cleanup_minutes, 0)),
    COALESCE(v.setup_minutes, 0), COALESCE(v.cleanup_minutes, 0), 'secured', true
  FROM public.event_days d
  JOIN public.booking_requests b ON b.id = d.booking_request_id
  JOIN public.event_days_venue dv ON dv.event_day_id = d.id
  JOIN public.venue_versions v ON v.organizer_id = b.organizer_id
    AND v.venue_id = dv.venue_id AND v.id = dv.venue_version_id
  WHERE d.starts_at IS NOT NULL AND d.ends_at IS NOT NULL
    AND (d.status = 'scheduled' OR (d.status = 'requested' AND EXISTS (
      SELECT FROM public.booking_payments p
      WHERE p.booking_request_id = d.booking_request_id AND p.status = 'paid'
    )))
  ON CONFLICT (event_day_id, venue_id) WHERE state IN ('held', 'secured')
  DO UPDATE SET venue_version_id = EXCLUDED.venue_version_id,
    occupied_start = EXCLUDED.occupied_start, occupied_end = EXCLUDED.occupied_end,
    setup_minutes = EXCLUDED.setup_minutes, cleanup_minutes = EXCLUDED.cleanup_minutes,
    updated_at = CURRENT_TIMESTAMP
  WHERE public.venue_reservations.legacy_backfill AND (
    public.venue_reservations.venue_version_id, public.venue_reservations.occupied_start,
    public.venue_reservations.occupied_end, public.venue_reservations.setup_minutes,
    public.venue_reservations.cleanup_minutes
  ) IS DISTINCT FROM (
    EXCLUDED.venue_version_id, EXCLUDED.occupied_start, EXCLUDED.occupied_end,
    EXCLUDED.setup_minutes, EXCLUDED.cleanup_minutes
  );
END $$;
REVOKE ALL ON FUNCTION public.backfill_venue_reservations() FROM PUBLIC;
SELECT public.backfill_venue_reservations();
COMMIT;
