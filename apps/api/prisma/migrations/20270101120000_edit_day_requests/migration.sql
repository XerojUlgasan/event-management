-- Enum values must be committed before their use in table constraints.
ALTER TYPE public.event_day_change_kind ADD VALUE 'edit_day';
ALTER TYPE public.event_day_change_status ADD VALUE 'outdated';

ALTER TABLE public.event_day_change_requests
  DROP CONSTRAINT day_change_proposal_check,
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
      WHEN 'edit_day' THEN jsonb_typeof(payload->'plan') = 'object'
        AND jsonb_typeof(payload->'plan'->'date') = 'string'
        AND payload->'plan'->>'date' ~ '^\d{4}-\d{2}-\d{2}$'
        AND (NOT (payload->'plan' ? 'services') OR jsonb_typeof(payload->'plan'->'services') = 'array')
        AND (payload->'plan'->'guestCount' = 'null'::jsonb OR jsonb_typeof(payload->'plan'->'guestCount') = 'number')
        AND jsonb_typeof(payload->'before') = 'object'
        AND jsonb_typeof(payload->'after') = 'object'
        AND payload - ARRAY['plan', 'before', 'after'] = '{}'::jsonb
        AND jsonb_typeof(payload->'before'->'date') = 'string'
        AND jsonb_typeof(payload->'after'->'date') = 'string'
        AND payload->'after'->>'date' = payload->'plan'->>'date'
        AND jsonb_typeof(payload->'before'->'services') = 'array'
        AND jsonb_typeof(payload->'after'->'services') = 'array'
        AND (payload->'before'->'guestCount' = 'null'::jsonb OR jsonb_typeof(payload->'before'->'guestCount') = 'number')
        AND (payload->'after'->'guestCount' = 'null'::jsonb OR jsonb_typeof(payload->'after'->'guestCount') = 'number')
      ELSE false END, false)
  );

ALTER TABLE public.event_day_change_requests
  DROP CONSTRAINT day_change_decision_check,
  ADD CONSTRAINT day_change_decision_check CHECK (
    (status::text = 'pending' AND decided_at IS NULL AND decided_by IS NULL)
    OR (status::text = 'outdated' AND decided_at IS NOT NULL AND decided_by IS NULL)
    OR (status::text NOT IN ('pending', 'outdated') AND decided_at IS NOT NULL AND decided_by IS NOT NULL)
  ),
  DROP CONSTRAINT day_change_replacement_check,
  ADD CONSTRAINT day_change_replacement_check CHECK (
    (replacement_day_id IS NOT NULL) =
      (status::text = 'approved' AND (kind::text = 'reschedule' OR
        (kind::text = 'edit_day' AND payload->'before'->>'date' IS DISTINCT FROM payload->'after'->>'date')))
    AND replacement_day_id IS DISTINCT FROM event_day_id
  );

-- Direct SQL writers may omit updated_at. Relevant changes must still advance it.
CREATE FUNCTION public.bump_changed_edit_day_revision() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF ROW(NEW.event_date, NEW.starts_at, NEW.ends_at, NEW.guest_count, NEW.setup, NEW.notes,
    NEW.venue_kind, NEW.customer_venue_name, NEW.customer_venue_address, NEW.customer_venue_instructions,
    NEW.status, NEW.replacement_event_day_id)
    IS DISTINCT FROM ROW(OLD.event_date, OLD.starts_at, OLD.ends_at, OLD.guest_count, OLD.setup, OLD.notes,
    OLD.venue_kind, OLD.customer_venue_name, OLD.customer_venue_address, OLD.customer_venue_instructions,
    OLD.status, OLD.replacement_event_day_id) THEN
    NEW.updated_at := greatest(NEW.updated_at, clock_timestamp(), OLD.updated_at + interval '1 microsecond');
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER edit_day_revision BEFORE UPDATE ON public.event_days
FOR EACH ROW EXECUTE FUNCTION public.bump_changed_edit_day_revision();

-- Bump the parent version immediately for child-only edits, serializing stale submissions.
CREATE FUNCTION public.bump_edit_day_revision() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW IS NOT DISTINCT FROM OLD THEN RETURN NEW; END IF;
  IF TG_OP <> 'INSERT' THEN
    UPDATE public.event_days SET updated_at = greatest(clock_timestamp(), updated_at + interval '1 microsecond') WHERE id = OLD.event_day_id;
  END IF;
  IF TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND NEW.event_day_id IS DISTINCT FROM OLD.event_day_id) THEN
    UPDATE public.event_days SET updated_at = greatest(clock_timestamp(), updated_at + interval '1 microsecond') WHERE id = NEW.event_day_id;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER edit_day_package_revision AFTER INSERT OR UPDATE OR DELETE ON public.event_days_package FOR EACH ROW EXECUTE FUNCTION public.bump_edit_day_revision();
CREATE TRIGGER edit_day_venue_revision AFTER INSERT OR UPDATE OR DELETE ON public.event_days_venue FOR EACH ROW EXECUTE FUNCTION public.bump_edit_day_revision();
CREATE TRIGGER edit_day_services_revision AFTER INSERT OR UPDATE OR DELETE ON public.event_days_services FOR EACH ROW EXECUTE FUNCTION public.bump_edit_day_revision();

-- Deferred so approval can finish its own writes before pending requests are invalidated.
CREATE FUNCTION public.invalidate_pending_edit_day() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  UPDATE public.event_day_change_requests r
  SET status = 'outdated', decided_at = clock_timestamp(), decided_by = NULL
  FROM public.event_days d
  WHERE d.id = NEW.id AND r.event_day_id = d.id AND r.kind::text = 'edit_day'
    AND r.status::text = 'pending' AND r.source_day_updated_at IS DISTINCT FROM d.updated_at;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER invalidate_pending_edit_day
AFTER UPDATE ON public.event_days DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW WHEN (OLD.updated_at IS DISTINCT FROM NEW.updated_at)
EXECUTE FUNCTION public.invalidate_pending_edit_day();
