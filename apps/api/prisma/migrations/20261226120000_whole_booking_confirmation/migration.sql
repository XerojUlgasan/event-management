BEGIN;
ALTER TYPE public.event_day_status ADD VALUE 'declined';
ALTER TYPE public.notification_type ADD VALUE 'event_day_declined';
ALTER TYPE public.notification_type ADD VALUE 'booking_confirmed';
COMMIT;

BEGIN;
DROP TABLE public.inquiry_feasibility_checks;
DROP TYPE public.inquiry_feasibility_type;
DROP TYPE public.inquiry_feasibility_status;

ALTER TABLE public.event_days
  DROP CONSTRAINT event_days_times_check,
  ADD CONSTRAINT event_days_times_check CHECK (
    status IN ('requested', 'cancelled', 'declined') OR (starts_at IS NOT NULL AND ends_at IS NOT NULL)
  ),
  ADD COLUMN decline_reason text,
  ADD COLUMN decision_at timestamptz,
  ADD COLUMN decision_by uuid REFERENCES public.users(id),
  ADD COLUMN decision_snapshot jsonb,
  ADD CONSTRAINT event_days_decline_reason_check CHECK (
    (status = 'declined' AND decline_reason IS NOT NULL
      AND char_length(decline_reason) <= 500 AND btrim(decline_reason) <> '')
    OR (status <> 'declined' AND decline_reason IS NULL)
  ),
  ADD CONSTRAINT event_days_decision_check CHECK (
    (decision_at IS NULL AND decision_by IS NULL AND decision_snapshot IS NULL)
    OR (decision_at IS NOT NULL AND decision_by IS NOT NULL AND decision_snapshot IS NOT NULL)
  );

ALTER TABLE public.inquiry_event_briefs
  DROP CONSTRAINT inquiry_event_briefs_pkey,
  ADD COLUMN id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  ADD CONSTRAINT inquiry_event_briefs_day_section_key UNIQUE (event_day_id, quotation_id);
CREATE INDEX inquiry_event_briefs_current_day_idx
  ON public.inquiry_event_briefs (event_day_id, confirmed_at DESC, id DESC);

-- Confirm only the plan, independently of catalog pricing or row revisions.
CREATE FUNCTION public.event_day_decision_scope(day_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT jsonb_build_object(
    'date', d.event_date,
    'start', extract(epoch FROM d.starts_at),
    'end', extract(epoch FROM d.ends_at),
    'timezone', b.time_zone,
    'guests', d.guest_count,
    'setup', d.setup,
    'notes', d.notes,
    'venue', (SELECT jsonb_build_array(venue_id, notes)
      FROM public.event_days_venue WHERE event_day_id = d.id),
    'package', (SELECT jsonb_build_array(selection.package_id, selection.notes,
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


-- Clear the stored decision on the first material plan change, even if a later
-- edit restores the old plan. The same comparison serves direct SQL and API writes.
CREATE FUNCTION public.clear_changed_event_day_decisions() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE day_id uuid;
DECLARE previous_day_id uuid;
BEGIN
  IF TG_TABLE_NAME = 'booking_requests' THEN
    UPDATE public.event_days d SET decision_at = NULL, decision_by = NULL, decision_snapshot = NULL
    WHERE d.booking_request_id = NEW.id AND d.status = 'requested'
      AND d.decision_snapshot IS NOT NULL
      AND d.decision_snapshot IS DISTINCT FROM public.event_day_decision_scope(d.id);
  ELSIF TG_TABLE_NAME = 'packages' THEN
    UPDATE public.event_days d SET decision_at = NULL, decision_by = NULL, decision_snapshot = NULL
    FROM public.event_days_package selection
    WHERE selection.package_id = NEW.id AND selection.event_day_id = d.id
      AND d.status = 'requested' AND d.decision_snapshot IS NOT NULL
      AND d.decision_snapshot IS DISTINCT FROM public.event_day_decision_scope(d.id);
  ELSE
    IF TG_TABLE_NAME = 'event_days' THEN
      day_id := NEW.id;
    ELSE
      IF TG_OP IN ('INSERT', 'UPDATE') THEN day_id := NEW.event_day_id; END IF;
      IF TG_OP IN ('DELETE', 'UPDATE') THEN previous_day_id := OLD.event_day_id; END IF;
    END IF;
    UPDATE public.event_days d SET decision_at = NULL, decision_by = NULL, decision_snapshot = NULL
    WHERE d.id IN (day_id, previous_day_id) AND d.status = 'requested' AND d.decision_snapshot IS NOT NULL
      AND d.decision_snapshot IS DISTINCT FROM public.event_day_decision_scope(d.id);
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER event_days_clear_decision
  AFTER UPDATE OF event_date, starts_at, ends_at, guest_count, setup, notes ON public.event_days
  FOR EACH ROW EXECUTE FUNCTION public.clear_changed_event_day_decisions();
CREATE TRIGGER event_days_package_clear_decision
  AFTER INSERT OR UPDATE OR DELETE ON public.event_days_package
  FOR EACH ROW EXECUTE FUNCTION public.clear_changed_event_day_decisions();
CREATE TRIGGER event_days_venue_clear_decision
  AFTER INSERT OR UPDATE OR DELETE ON public.event_days_venue
  FOR EACH ROW EXECUTE FUNCTION public.clear_changed_event_day_decisions();
CREATE TRIGGER event_days_services_clear_decision
  AFTER INSERT OR UPDATE OR DELETE ON public.event_days_services
  FOR EACH ROW EXECUTE FUNCTION public.clear_changed_event_day_decisions();
CREATE TRIGGER booking_requests_clear_day_decisions
  AFTER UPDATE OF time_zone ON public.booking_requests
  FOR EACH ROW WHEN (OLD.time_zone IS DISTINCT FROM NEW.time_zone)
  EXECUTE FUNCTION public.clear_changed_event_day_decisions();
CREATE TRIGGER private_packages_clear_day_decisions
  AFTER UPDATE OF max_guests, contents, addons, duration_minutes, venue_id, venue_is_optional ON public.packages
  FOR EACH ROW WHEN (NEW.package_type = 'custom')
  EXECUTE FUNCTION public.clear_changed_event_day_decisions();

CREATE OR REPLACE FUNCTION public.enforce_booking_quotation_history() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'draft' THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'Delivered quotations cannot be deleted' USING ERRCODE='23514';
  END IF;
  IF NEW.previous_quotation_id IS NOT NULL AND NOT EXISTS (
    SELECT FROM public.booking_quotations
    WHERE id=NEW.previous_quotation_id AND version<NEW.version
  ) THEN RAISE EXCEPTION 'Invalid quotation predecessor' USING ERRCODE='23514'; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' THEN RAISE EXCEPTION 'Create a draft first' USING ERRCODE='23514'; END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id,NEW.version,NEW.booking_request_id) IS DISTINCT FROM
      (OLD.id,OLD.version,OLD.booking_request_id)
    OR OLD.status IN ('superseded','outdated') THEN
    RAISE EXCEPTION 'Quotation identity and history are immutable' USING ERRCODE='23514';
  END IF;
  IF OLD.status='sent' THEN
    IF NEW.status='draft' OR
      (NEW.currency,NEW.terms,NEW.previous_quotation_id,NEW.created_by,
       NEW.created_at,NEW.sent_at,NEW.expiry_days,NEW.down_payment_minor)
      IS DISTINCT FROM
      (OLD.currency,OLD.terms,OLD.previous_quotation_id,OLD.created_by,
       OLD.created_at,OLD.sent_at,OLD.expiry_days,OLD.down_payment_minor)
      OR ((OLD.customer_response IS NOT NULL OR
           NEW.status IN ('superseded','outdated')) AND
        (NEW.customer_response,NEW.responded_by,NEW.responded_at,
         NEW.response_message) IS DISTINCT FROM
        (OLD.customer_response,OLD.responded_by,OLD.responded_at,
         OLD.response_message))
      OR (NEW.withdrawn_at IS DISTINCT FROM OLD.withdrawn_at AND
        (OLD.customer_response IS DISTINCT FROM 'accepted'
         OR OLD.withdrawn_at IS NOT NULL OR NEW.status <> 'sent'
         OR EXISTS (
           SELECT FROM public.inquiry_event_briefs brief
           JOIN public.event_days_quotations section ON section.id=brief.quotation_id
           WHERE section.booking_quotation_id=OLD.id
         )))
    THEN
      RAISE EXCEPTION 'Delivered quotation and response are immutable' USING ERRCODE='23514';
    END IF;
    IF OLD.customer_response IS NULL AND NEW.customer_response IS NOT NULL AND NOT EXISTS (
      SELECT FROM public.booking_requests
      WHERE id=NEW.booking_request_id AND customer_id=NEW.responded_by
    ) THEN RAISE EXCEPTION 'Only the customer can respond' USING ERRCODE='23514'; END IF;
    RETURN NEW;
  END IF;
  IF NEW.status IN ('superseded','outdated') OR NEW.customer_response IS NOT NULL THEN
    RAISE EXCEPTION 'A draft must be sent before a decision' USING ERRCODE='23514';
  END IF;
  IF NEW.status='sent' AND (
    NOT EXISTS (
      SELECT FROM public.event_days_quotations
      WHERE booking_quotation_id=NEW.id
    )
    OR EXISTS (
      SELECT FROM public.event_days d
      LEFT JOIN public.event_days_quotations s
        ON s.event_day_id=d.id AND s.booking_quotation_id=NEW.id
      WHERE d.booking_request_id=NEW.booking_request_id
        AND ((d.status IN ('requested', 'scheduled') AND s.reviewed_at IS NULL)
          OR (d.status='requested' AND
              d.decision_snapshot IS DISTINCT FROM public.event_day_decision_scope(d.id))
          OR (d.status NOT IN ('requested', 'scheduled') AND s.id IS NOT NULL))
    )
  ) THEN RAISE EXCEPTION 'Confirm requested days and review all quotation sections before sending' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;


CREATE OR REPLACE FUNCTION public.enforce_day_confirmation() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Confirmed event briefs are immutable' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (SELECT FROM public.event_days WHERE id = NEW.event_day_id
      AND booking_request_id = NEW.booking_request_id AND status = 'scheduled' FOR SHARE) THEN
    RAISE EXCEPTION 'Only a scheduled day can be confirmed' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (
    SELECT FROM public.event_days_quotations section
    JOIN public.booking_quotations quote ON quote.id = section.booking_quotation_id
    WHERE section.id = NEW.quotation_id AND section.event_day_id = NEW.event_day_id
      AND quote.booking_request_id = NEW.booking_request_id AND quote.status = 'sent'
      AND quote.customer_response = 'accepted' AND quote.withdrawn_at IS NULL
      AND section.reviewed_at IS NOT NULL
    FOR UPDATE OF quote
  ) OR EXISTS (
    SELECT FROM public.event_days_quotation_reviews
    WHERE quotation_id = NEW.quotation_id AND status = 'pending'
  ) THEN
    RAISE EXCEPTION 'Confirmation needs the current accepted quotation with no pending reviews'
      USING ERRCODE = '23514';
  END IF;
  IF NOT public.is_active_organizer_manager(NEW.organizer_id, NEW.confirmed_by) THEN
    RAISE EXCEPTION 'Event day confirmation requires an active organizer manager' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.enforce_day_quotation_review_history() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE header_status public.quotation_status; owner_id uuid; day_id uuid; quote_version integer;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Quotation review history cannot be deleted' USING ERRCODE = '23514';
  END IF;

  SELECT h.status, b.organizer_id, d.id, h.version INTO header_status, owner_id, day_id, quote_version
  FROM public.event_days_quotations q
  JOIN public.booking_quotations h ON h.id=q.booking_quotation_id
  JOIN public.event_days d ON d.id = q.event_day_id
  JOIN public.booking_requests b ON b.id = d.booking_request_id
  WHERE q.id = NEW.quotation_id FOR NO KEY UPDATE OF h;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'pending' OR header_status IS NULL
      OR header_status NOT IN ('sent', 'outdated')
      OR EXISTS (
        SELECT FROM public.event_days_quotations q
        JOIN public.booking_quotations h ON h.id = q.booking_quotation_id
        WHERE q.event_day_id = day_id AND h.version > quote_version AND h.status <> 'draft'
      ) THEN
      RAISE EXCEPTION 'New reviews must be pending on the latest delivered quotation for the day' USING ERRCODE = '23514';
    END IF;
  ELSE
    IF OLD.status <> 'pending' OR NEW.status = 'pending'
      OR ROW(NEW.id, NEW.quotation_id, NEW.change_type, NEW.previous_snapshot,
        NEW.current_snapshot, NEW.changed_by, NEW.created_at) IS DISTINCT FROM
        ROW(OLD.id, OLD.quotation_id, OLD.change_type, OLD.previous_snapshot,
        OLD.current_snapshot, OLD.changed_by, OLD.created_at) THEN
      RAISE EXCEPTION 'Only pending quotation reviews can be resolved and their snapshots are immutable' USING ERRCODE = '23514';
    END IF;
    IF NOT public.is_active_organizer_manager(owner_id, NEW.reviewed_by) THEN
      RAISE EXCEPTION 'Quotation review requires an active organizer manager' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;

COMMIT;
