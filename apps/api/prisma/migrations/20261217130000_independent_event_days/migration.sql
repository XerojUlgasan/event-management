BEGIN;

-- This cutover has no legacy conversion. Fail before changing any existing booking.
LOCK TABLE public.booking_requests IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT FROM public.booking_requests) THEN
    RAISE EXCEPTION 'Independent event days require a clean booking database';
  END IF;
END $$;

CREATE TYPE public.booking_status AS ENUM ('under_review', 'needs_details', 'accepted', 'declined', 'cancelled');
CREATE TYPE public.event_day_status AS ENUM ('requested', 'scheduled', 'postponed', 'moved', 'cancelled');
CREATE TYPE public.selection_added_by AS ENUM ('customer', 'organizer');
CREATE TYPE public.quotation_status AS ENUM ('draft', 'sent', 'superseded');
CREATE TYPE public.currency_code AS ENUM ('PHP');
CREATE TYPE public.quotation_item_type AS ENUM ('package', 'venue', 'service', 'fee', 'discount');
CREATE TYPE public.quotation_change_type AS ENUM ('venue', 'package', 'service', 'schedule', 'guest_count', 'setup');
CREATE TYPE public.quotation_review_status AS ENUM ('pending', 'no_revision_needed', 'revised');

ALTER TABLE public.messages DROP CONSTRAINT messages_quotation_id_fkey;
DROP TRIGGER messages_quotation_booking ON public.messages;
ALTER TABLE public.inquiry_event_briefs
  DROP CONSTRAINT inquiry_event_briefs_booking_request_id_quotation_id_fkey,
  DROP CONSTRAINT inquiry_event_briefs_confirmation_check,
  DROP CONSTRAINT inquiry_event_briefs_pkey,
  DROP COLUMN budget_revision;
DROP TABLE public.quotations, public.event_services;
DROP FUNCTION public.enforce_quotation_booking_links(), public.enforce_planning_quotation_scope(),
  public.clemora_quotation_total(integer, jsonb), public.clemora_quotation_items_valid(jsonb),
  public.clemora_legacy_quotation_items_valid(jsonb), public.valid_event_service_pricing(jsonb, boolean);

DROP TRIGGER booking_requests_catalog_package ON public.booking_requests;
DROP FUNCTION public.enforce_inquiry_catalog_package();
ALTER TABLE public.booking_requests
  DROP CONSTRAINT booking_requests_status_check,
  DROP CONSTRAINT booking_requests_submitted_fields_check,
  DROP COLUMN reference,
  DROP COLUMN package_id,
  DROP COLUMN venue_id,
  DROP COLUMN dates_are_alternatives,
  DROP COLUMN inquiry_details,
  DROP COLUMN agreed_details,
  ADD COLUMN contact_name text,
  ADD COLUMN phone_number text,
  ADD COLUMN budget text,
  ADD COLUMN notes text,
  ALTER COLUMN submitted_at DROP DEFAULT,
  ALTER COLUMN status DROP DEFAULT,
  ALTER COLUMN status TYPE public.booking_status USING status::public.booking_status,
  ALTER COLUMN status SET DEFAULT 'under_review',
  ADD CONSTRAINT booking_requests_submitted_fields_check CHECK (
    submitted_at IS NULL OR (
      customer_id IS NOT NULL
      AND nullif(trim(event_type), '') IS NOT NULL
      AND nullif(trim(time_zone), '') IS NOT NULL
      AND nullif(trim(contact_name), '') IS NOT NULL
      AND nullif(trim(phone_number), '') IS NOT NULL
    )
  );
ALTER TABLE public.booking_request_status_history
  DROP CONSTRAINT booking_request_status_history_status_check,
  ALTER COLUMN status TYPE public.booking_status USING status::public.booking_status;

-- Quotation drafts now have their own daily header and item rows.
ALTER TABLE public.inquiry_workflows
  DROP CONSTRAINT inquiry_workflows_details_check,
  ADD CONSTRAINT inquiry_workflows_details_check CHECK (
    jsonb_typeof(details) = 'object'
    AND NOT details ?| ARRAY['agreedScope', 'feasibilityChecks', 'consultation']
  );

DROP INDEX public.inquiry_feasibility_checks_booking_budget_key;
ALTER TABLE public.inquiry_feasibility_checks
  DROP CONSTRAINT inquiry_feasibility_checks_scope_check,
  ALTER COLUMN event_day_id SET NOT NULL;

DROP TRIGGER event_days_links ON public.event_days;
DROP FUNCTION public.enforce_event_day_links();
DROP INDEX public.event_days_requested_date_key, public.event_days_booking_request_id_day_idx;
ALTER TABLE public.event_days RENAME COLUMN day TO event_date;
ALTER TABLE public.event_days
  DROP CONSTRAINT event_days_status_check,
  DROP CONSTRAINT event_days_times_check,
  DROP CONSTRAINT event_days_replacement_status_check,
  DROP COLUMN venue_organizer_id,
  DROP COLUMN venue_id,
  DROP COLUMN venue_name,
  DROP COLUMN venue_details,
  ADD COLUMN guest_count integer CHECK (guest_count > 0),
  ADD COLUMN notes text,
  ALTER COLUMN status DROP DEFAULT,
  ALTER COLUMN status TYPE public.event_day_status USING status::public.event_day_status,
  ALTER COLUMN status SET DEFAULT 'requested',
  ADD CONSTRAINT event_days_finite_schedule_check CHECK (
    isfinite(event_date) AND (starts_at IS NULL OR isfinite(starts_at)) AND (ends_at IS NULL OR isfinite(ends_at))
  ),
  ADD CONSTRAINT event_days_times_check CHECK (
    status IN ('requested', 'cancelled') OR (starts_at IS NOT NULL AND ends_at IS NOT NULL)
  ),
  ADD CONSTRAINT event_days_replacement_status_check CHECK (
    (status = 'moved') = (replacement_event_day_id IS NOT NULL)
  );
CREATE INDEX event_days_booking_date_created_id_idx
  ON public.event_days (booking_request_id, event_date, created_at, id);
CREATE UNIQUE INDEX event_days_requested_date_key
  ON public.event_days (booking_request_id, event_date) WHERE status = 'requested';

CREATE TABLE public.event_days_venue (
  event_day_id uuid PRIMARY KEY REFERENCES public.event_days(id) ON DELETE CASCADE,
  venue_id uuid NOT NULL REFERENCES public.venues(id) ON DELETE RESTRICT,
  added_by public.selection_added_by NOT NULL,
  notes text,
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  updated_at timestamptz(6) NOT NULL DEFAULT now()
);
CREATE INDEX event_days_venue_venue_id_idx ON public.event_days_venue (venue_id);

CREATE TABLE public.event_days_package (
  event_day_id uuid PRIMARY KEY REFERENCES public.event_days(id) ON DELETE CASCADE,
  package_id uuid NOT NULL REFERENCES public.packages(id) ON DELETE RESTRICT,
  added_by public.selection_added_by NOT NULL,
  notes text,
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  updated_at timestamptz(6) NOT NULL DEFAULT now()
);
CREATE INDEX event_days_package_package_id_idx ON public.event_days_package (package_id);

CREATE TABLE public.event_days_services (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_day_id uuid NOT NULL REFERENCES public.event_days(id) ON DELETE CASCADE,
  service_id uuid NOT NULL REFERENCES public.services(id) ON DELETE RESTRICT,
  requested_hours numeric CHECK (requested_hours > 0 AND requested_hours <= 2147483647),
  added_by public.selection_added_by NOT NULL,
  notes text,
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  updated_at timestamptz(6) NOT NULL DEFAULT now(),
  UNIQUE (event_day_id, service_id)
);
CREATE INDEX event_days_services_service_id_idx ON public.event_days_services (service_id);

CREATE TABLE public.event_days_quotations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_day_id uuid NOT NULL REFERENCES public.event_days(id) ON DELETE RESTRICT,
  version integer NOT NULL CHECK (version > 0),
  status public.quotation_status NOT NULL DEFAULT 'draft',
  currency public.currency_code NOT NULL DEFAULT 'PHP',
  terms text,
  previous_quotation_id uuid,
  revision_reason text,
  created_by uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  sent_at timestamptz(6),
  superseded_at timestamptz(6),
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  updated_at timestamptz(6) NOT NULL DEFAULT now(),
  UNIQUE (event_day_id, version),
  UNIQUE (event_day_id, id),
  CONSTRAINT event_days_quotations_previous_same_day_fkey
    FOREIGN KEY (event_day_id, previous_quotation_id)
    REFERENCES public.event_days_quotations(event_day_id, id) ON DELETE RESTRICT,
  CONSTRAINT event_days_quotations_lifecycle_check CHECK (
    (status = 'draft' AND sent_at IS NULL AND superseded_at IS NULL)
    OR (status = 'sent' AND sent_at IS NOT NULL AND superseded_at IS NULL)
    OR (status = 'superseded' AND sent_at IS NOT NULL AND superseded_at IS NOT NULL AND superseded_at >= sent_at)
  )
);
CREATE UNIQUE INDEX event_days_quotations_one_sent_per_day
  ON public.event_days_quotations (event_day_id) WHERE status = 'sent';
CREATE INDEX event_days_quotations_previous_quotation_id_idx
  ON public.event_days_quotations (previous_quotation_id);
CREATE INDEX event_days_quotations_created_by_idx ON public.event_days_quotations (created_by);

CREATE TABLE public.event_days_quotations_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quotation_id uuid NOT NULL REFERENCES public.event_days_quotations(id) ON DELETE CASCADE,
  item_type public.quotation_item_type NOT NULL,
  package_id uuid REFERENCES public.packages(id) ON DELETE RESTRICT,
  venue_id uuid REFERENCES public.venues(id) ON DELETE RESTRICT,
  service_id uuid REFERENCES public.services(id) ON DELETE RESTRICT,
  name text NOT NULL CHECK (length(trim(name)) > 0),
  description text,
  fixed_price_minor bigint NOT NULL CHECK (fixed_price_minor >= 0),
  included_hours numeric CHECK (included_hours BETWEEN 0 AND 2147483647 AND included_hours = trunc(included_hours)),
  hourly_rate_minor bigint CHECK (hourly_rate_minor >= 0),
  total_hours numeric CHECK (total_hours BETWEEN 1 AND 2147483647 AND total_hours = trunc(total_hours)),
  sort_order integer NOT NULL CHECK (sort_order >= 0),
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  updated_at timestamptz(6) NOT NULL DEFAULT now(),
  CONSTRAINT event_days_quotations_items_catalog_check CHECK (
    (item_type = 'package') = (package_id IS NOT NULL)
    AND (item_type = 'venue') = (venue_id IS NOT NULL)
    AND (item_type = 'service') = (service_id IS NOT NULL)
  ),
  CONSTRAINT event_days_quotations_items_hours_check CHECK (
    item_type = 'service' OR (included_hours IS NULL AND hourly_rate_minor IS NULL AND total_hours IS NULL)
  )
);
CREATE INDEX event_days_quotations_items_quote_sort_idx
  ON public.event_days_quotations_items (quotation_id, sort_order, id);
CREATE INDEX event_days_quotations_items_package_id_idx ON public.event_days_quotations_items (package_id);
CREATE INDEX event_days_quotations_items_venue_id_idx ON public.event_days_quotations_items (venue_id);
CREATE INDEX event_days_quotations_items_service_id_idx ON public.event_days_quotations_items (service_id);

CREATE TABLE public.event_days_quotation_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quotation_id uuid NOT NULL REFERENCES public.event_days_quotations(id) ON DELETE RESTRICT,
  change_type public.quotation_change_type NOT NULL,
  previous_snapshot jsonb NOT NULL CHECK (jsonb_typeof(previous_snapshot) = 'object'),
  current_snapshot jsonb NOT NULL CHECK (jsonb_typeof(current_snapshot) = 'object'),
  status public.quotation_review_status NOT NULL DEFAULT 'pending',
  changed_by uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  reviewed_by uuid REFERENCES public.users(id) ON DELETE RESTRICT,
  reviewed_at timestamptz(6),
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  CONSTRAINT event_days_quotation_reviews_resolution_check CHECK (
    (status = 'pending' AND reviewed_by IS NULL AND reviewed_at IS NULL)
    OR (status <> 'pending' AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL AND reviewed_at >= created_at)
  )
);
CREATE INDEX event_days_quotation_reviews_quotation_id_idx ON public.event_days_quotation_reviews (quotation_id);
CREATE INDEX event_days_quotation_reviews_pending_idx
  ON public.event_days_quotation_reviews (quotation_id) WHERE status = 'pending';

ALTER TABLE public.messages ADD CONSTRAINT messages_quotation_id_fkey
  FOREIGN KEY (quotation_id) REFERENCES public.event_days_quotations(id) ON DELETE RESTRICT;
ALTER TABLE public.inquiry_event_briefs
  ADD COLUMN event_day_id uuid PRIMARY KEY,
  ADD CONSTRAINT inquiry_event_briefs_day_booking_fkey
    FOREIGN KEY (event_day_id, booking_request_id) REFERENCES public.event_days(id, booking_request_id) ON DELETE RESTRICT,
  ADD CONSTRAINT inquiry_event_briefs_day_quotation_fkey
    FOREIGN KEY (event_day_id, quotation_id) REFERENCES public.event_days_quotations(event_day_id, id) ON DELETE RESTRICT;
CREATE INDEX inquiry_event_briefs_booking_request_id_idx ON public.inquiry_event_briefs (booking_request_id);

-- Existing API writers never transfer records between organizers. Keep that identity stable
-- because the eight-table shape derives organizer ownership through parent rows.
CREATE FUNCTION public.keep_organizer_identity() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.organizer_id IS DISTINCT FROM OLD.organizer_id THEN
    RAISE EXCEPTION 'Organizer ownership is immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER booking_requests_organizer_identity BEFORE UPDATE OF organizer_id ON public.booking_requests
  FOR EACH ROW EXECUTE FUNCTION public.keep_organizer_identity();
CREATE TRIGGER packages_organizer_identity BEFORE UPDATE OF organizer_id ON public.packages
  FOR EACH ROW EXECUTE FUNCTION public.keep_organizer_identity();
CREATE TRIGGER venues_organizer_identity BEFORE UPDATE OF organizer_id ON public.venues
  FOR EACH ROW EXECUTE FUNCTION public.keep_organizer_identity();
CREATE TRIGGER services_organizer_identity BEFORE UPDATE OF organizer_id ON public.services
  FOR EACH ROW EXECUTE FUNCTION public.keep_organizer_identity();

CREATE FUNCTION public.enforce_event_day_schedule() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE booking_time_zone text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.id <> OLD.id OR NEW.booking_request_id <> OLD.booking_request_id
      OR (OLD.status <> 'requested' AND NEW.status = 'requested') THEN
      RAISE EXCEPTION 'An event day cannot change identity or return to planning' USING ERRCODE = '23514';
    END IF;
    IF ROW(NEW.event_date, NEW.starts_at, NEW.ends_at) IS DISTINCT FROM ROW(OLD.event_date, OLD.starts_at, OLD.ends_at)
      AND EXISTS (SELECT FROM public.inquiry_event_briefs WHERE event_day_id = OLD.id) THEN
      RAISE EXCEPTION 'Use the event day move workflow to change a confirmed schedule' USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW.status IN ('scheduled', 'moved', 'postponed') THEN
    SELECT time_zone INTO booking_time_zone FROM public.booking_requests
      WHERE id = NEW.booking_request_id FOR SHARE;
    IF booking_time_zone IS NULL
      OR NOT EXISTS (SELECT FROM pg_timezone_names WHERE name = booking_time_zone)
      OR (NEW.starts_at AT TIME ZONE booking_time_zone)::date IS DISTINCT FROM NEW.event_date THEN
      RAISE EXCEPTION 'The start must match the event date in a valid booking time zone' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF NEW.replacement_event_day_id IS NOT NULL AND EXISTS (
    SELECT FROM public.event_days WHERE id = NEW.replacement_event_day_id AND status = 'requested'
  ) THEN
    RAISE EXCEPTION 'A replacement must be an operational day' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER event_days_schedule BEFORE INSERT OR UPDATE OF id, booking_request_id, event_date,
  starts_at, ends_at, status, replacement_event_day_id ON public.event_days
  FOR EACH ROW EXECUTE FUNCTION public.enforce_event_day_schedule();

CREATE FUNCTION public.recheck_event_day_time_zone() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF EXISTS (SELECT FROM public.event_days WHERE booking_request_id = NEW.id
       AND status IN ('scheduled', 'moved', 'postponed')) THEN
    IF NEW.time_zone IS NULL OR NOT EXISTS (SELECT FROM pg_timezone_names WHERE name = NEW.time_zone)
      OR EXISTS (SELECT FROM public.event_days WHERE booking_request_id = NEW.id
        AND status IN ('scheduled', 'moved', 'postponed')
        AND (starts_at AT TIME ZONE NEW.time_zone)::date <> event_date) THEN
      RAISE EXCEPTION 'The booking time zone must preserve its scheduled event dates' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER booking_requests_day_time_zone BEFORE UPDATE OF time_zone ON public.booking_requests
  FOR EACH ROW WHEN (OLD.time_zone IS DISTINCT FROM NEW.time_zone)
  EXECUTE FUNCTION public.recheck_event_day_time_zone();

CREATE FUNCTION public.check_day_catalog_scope(
  day_id uuid, selected_package uuid, selected_venue uuid, selected_service uuid
) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE booking_id uuid; owner_id uuid;
BEGIN
  SELECT b.id, b.organizer_id INTO booking_id, owner_id
  FROM public.event_days d JOIN public.booking_requests b ON b.id = d.booking_request_id
  WHERE d.id = day_id;

  IF (selected_package IS NOT NULL AND NOT EXISTS (
    SELECT FROM public.packages WHERE id = selected_package AND organizer_id = owner_id
      AND (package_type = 'catalog' OR custom_for_booking_request_id = booking_id)
  )) OR (selected_venue IS NOT NULL AND NOT EXISTS (
    SELECT FROM public.venues WHERE id = selected_venue AND organizer_id = owner_id
  )) OR (selected_service IS NOT NULL AND NOT EXISTS (
    SELECT FROM public.services WHERE id = selected_service AND organizer_id = owner_id
  )) THEN
    RAISE EXCEPTION 'Catalog record is outside the event day scope' USING ERRCODE = '23514';
  END IF;
END $$;

-- The trigger can call the private guard when the server uses a non-owner role.
CREATE FUNCTION public.enforce_event_day_selection_scope() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF TG_TABLE_NAME = 'event_days_package' THEN
    PERFORM public.check_day_catalog_scope(NEW.event_day_id, NEW.package_id, NULL, NULL);
  ELSIF TG_TABLE_NAME = 'event_days_venue' THEN
    PERFORM public.check_day_catalog_scope(NEW.event_day_id, NULL, NEW.venue_id, NULL);
  ELSE
    PERFORM public.check_day_catalog_scope(NEW.event_day_id, NULL, NULL, NEW.service_id);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER event_days_package_scope BEFORE INSERT OR UPDATE OF event_day_id, package_id ON public.event_days_package
  FOR EACH ROW EXECUTE FUNCTION public.enforce_event_day_selection_scope();
CREATE TRIGGER event_days_venue_scope BEFORE INSERT OR UPDATE OF event_day_id, venue_id ON public.event_days_venue
  FOR EACH ROW EXECUTE FUNCTION public.enforce_event_day_selection_scope();
CREATE TRIGGER event_days_services_scope BEFORE INSERT OR UPDATE OF event_day_id, service_id ON public.event_days_services
  FOR EACH ROW EXECUTE FUNCTION public.enforce_event_day_selection_scope();

-- Store a draft header, then write its items. In the send transaction, supersede the prior
-- sent quote (if any), mark the draft sent, and link the delivery message to that version.
CREATE FUNCTION public.enforce_day_quotation_history() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'draft' THEN
      RAISE EXCEPTION 'Delivered quotations cannot be deleted' USING ERRCODE = '23514';
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' THEN
      RAISE EXCEPTION 'Create a draft before sending a quotation' USING ERRCODE = '23514';
    END IF;
  ELSE
    IF ROW(NEW.id, NEW.event_day_id, NEW.version) IS DISTINCT FROM ROW(OLD.id, OLD.event_day_id, OLD.version) THEN
      RAISE EXCEPTION 'Quotation identity is immutable' USING ERRCODE = '23514';
    END IF;
    IF OLD.status <> 'draft' THEN
      IF OLD.status <> 'sent' OR NEW.status <> 'superseded'
        OR ROW(NEW.currency, NEW.terms, NEW.previous_quotation_id, NEW.revision_reason,
          NEW.created_by, NEW.sent_at, NEW.created_at) IS DISTINCT FROM
          ROW(OLD.currency, OLD.terms, OLD.previous_quotation_id, OLD.revision_reason,
          OLD.created_by, OLD.sent_at, OLD.created_at) THEN
        RAISE EXCEPTION 'Delivered quotation content is immutable' USING ERRCODE = '23514';
      END IF;
      RETURN NEW;
    END IF;
    IF NEW.status = 'superseded' THEN
      RAISE EXCEPTION 'Only sent quotations can be superseded' USING ERRCODE = '23514';
    END IF;
    IF NEW.status = 'sent' AND EXISTS (
      SELECT FROM public.event_days_quotations_items
      WHERE quotation_id = NEW.id AND hourly_rate_minor IS NOT NULL AND total_hours IS NULL
    ) THEN
      RAISE EXCEPTION 'An hourly quotation item needs quoted hours before sending' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF NEW.previous_quotation_id IS NOT NULL AND NOT EXISTS (
    SELECT FROM public.event_days_quotations
    WHERE id = NEW.previous_quotation_id AND event_day_id = NEW.event_day_id AND version < NEW.version
  ) THEN
    RAISE EXCEPTION 'A quotation must revise an earlier version of the same day' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER event_days_quotations_history BEFORE INSERT OR UPDATE OR DELETE ON public.event_days_quotations
  FOR EACH ROW EXECUTE FUNCTION public.enforce_day_quotation_history();

CREATE FUNCTION public.enforce_day_quotation_item_history() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE day_id uuid; header_status public.quotation_status; quote_id uuid;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.quotation_id <> OLD.quotation_id THEN
    RAISE EXCEPTION 'A quotation item cannot change its quotation' USING ERRCODE = '23514';
  END IF;
  quote_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.quotation_id ELSE NEW.quotation_id END;
  -- Serialize item writes with delivery. A cascade can only delete a draft header.
  SELECT event_day_id, status INTO day_id, header_status FROM public.event_days_quotations
    WHERE id = quote_id FOR NO KEY UPDATE;
  IF TG_OP = 'DELETE' AND NOT FOUND THEN
    RETURN OLD;
  END IF;
  IF header_status IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'Only drafts can change quotation items' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  PERFORM public.check_day_catalog_scope(day_id, NEW.package_id, NEW.venue_id, NEW.service_id);
  RETURN NEW;
END $$;
CREATE TRIGGER event_days_quotations_items_history BEFORE INSERT OR UPDATE OR DELETE ON public.event_days_quotations_items
  FOR EACH ROW EXECUTE FUNCTION public.enforce_day_quotation_item_history();

CREATE FUNCTION public.is_active_organizer_manager(owner_id uuid, actor_id uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT FROM public.organizer_memberships
    WHERE organizer_id = owner_id AND user_id = actor_id
      AND (role = 'admin' OR (role = 'owner' AND activated_at IS NOT NULL))
  );
$$;

CREATE FUNCTION public.enforce_day_quotation_review_history() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE header_status public.quotation_status; owner_id uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Quotation review history cannot be deleted' USING ERRCODE = '23514';
  END IF;

  SELECT q.status, b.organizer_id INTO header_status, owner_id
  FROM public.event_days_quotations q
  JOIN public.event_days d ON d.id = q.event_day_id
  JOIN public.booking_requests b ON b.id = d.booking_request_id
  WHERE q.id = NEW.quotation_id FOR NO KEY UPDATE OF q;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'pending' OR header_status IS DISTINCT FROM 'sent' THEN
      RAISE EXCEPTION 'New reviews must be pending on the current sent quotation' USING ERRCODE = '23514';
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
CREATE TRIGGER event_days_quotation_reviews_history BEFORE INSERT OR UPDATE OR DELETE ON public.event_days_quotation_reviews
  FOR EACH ROW EXECUTE FUNCTION public.enforce_day_quotation_review_history();

CREATE FUNCTION public.enforce_day_quotation_message() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE conversation_booking uuid;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.quotation_id IS NOT NULL THEN
    IF ROW(NEW.quotation_id, NEW.conversation_id) IS DISTINCT FROM ROW(OLD.quotation_id, OLD.conversation_id) THEN
      RAISE EXCEPTION 'Delivered quotation message links are immutable' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.quotation_id IS NOT NULL THEN
    SELECT booking_request_id INTO conversation_booking FROM public.conversations
      WHERE id = NEW.conversation_id FOR SHARE;
    IF NOT EXISTS (
      SELECT FROM public.event_days_quotations q JOIN public.event_days d ON d.id = q.event_day_id
      WHERE q.id = NEW.quotation_id AND d.booking_request_id = conversation_booking AND q.status = 'sent'
    ) THEN
      RAISE EXCEPTION 'A quotation message must deliver a sent quotation to its booking conversation' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER messages_quotation_booking BEFORE INSERT OR UPDATE OF quotation_id, conversation_id ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.enforce_day_quotation_message();

CREATE FUNCTION public.keep_quotation_conversation_booking() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF EXISTS (SELECT FROM public.messages WHERE conversation_id = OLD.id AND quotation_id IS NOT NULL) THEN
    RAISE EXCEPTION 'A conversation with delivered quotations cannot change its booking' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER conversations_quotation_booking BEFORE UPDATE OF booking_request_id ON public.conversations
  FOR EACH ROW WHEN (OLD.booking_request_id IS DISTINCT FROM NEW.booking_request_id)
  EXECUTE FUNCTION public.keep_quotation_conversation_booking();

-- Schedule the specific day before pinning the current quotation in the same transaction.
CREATE FUNCTION public.enforce_day_confirmation() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE header_status public.quotation_status;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Confirmed event briefs are immutable' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (SELECT FROM public.event_days WHERE id = NEW.event_day_id
      AND booking_request_id = NEW.booking_request_id AND status = 'scheduled' FOR SHARE) THEN
    RAISE EXCEPTION 'Only a scheduled day can be confirmed' USING ERRCODE = '23514';
  END IF;
  SELECT status INTO header_status FROM public.event_days_quotations
    WHERE id = NEW.quotation_id AND event_day_id = NEW.event_day_id FOR NO KEY UPDATE;
  IF header_status IS DISTINCT FROM 'sent' OR EXISTS (
    SELECT FROM public.event_days_quotation_reviews WHERE quotation_id = NEW.quotation_id AND status = 'pending'
  ) THEN
    RAISE EXCEPTION 'Confirmation needs the current sent quotation with no pending reviews' USING ERRCODE = '23514';
  END IF;
  IF NOT public.is_active_organizer_manager(NEW.organizer_id, NEW.confirmed_by) THEN
    RAISE EXCEPTION 'Event day confirmation requires an active organizer manager' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER inquiry_event_briefs_confirm_day BEFORE INSERT OR UPDATE OR DELETE ON public.inquiry_event_briefs
  FOR EACH ROW EXECUTE FUNCTION public.enforce_day_confirmation();

-- Enum audit of the surviving schema: use native enums for classifications already
-- closed by current CHECKs. Booking history shares booking_status; catalog listings
-- share catalog_event_type; the timeline retains its existing event_timeline_status.
-- Roles, job/tool/payment statuses and review statuses have distinct lifecycles.
-- The subscription checkout plan writer fixes currency to PHP; reuse currency_code.
-- An unknown stored currency makes the conversion fail without rewriting the record.
-- Keep messages.inquiry_milestone and background_jobs.type open: their existing
-- writers and stored values are extensible beyond the currently registered codes.
-- Keep booking event_type, follow_up_action, received_via, other user-entered text,
-- tool/error identifiers, provider data and audit action/entity/plan codes open.
-- JSON document classifications retain their own shape validation.
CREATE TYPE public.user_role AS ENUM ('admin', 'customer', 'super_admin');
CREATE TYPE public.organizer_membership_role AS ENUM ('owner', 'admin', 'customer');
CREATE TYPE public.message_sender_role AS ENUM ('customer', 'admin', 'assistant');
CREATE TYPE public.notification_type AS ENUM ('booking_request_created', 'booking_status_updated', 'quotation_sent', 'human_review_requested');
CREATE TYPE public.package_type AS ENUM ('catalog', 'custom');
CREATE TYPE public.catalog_event_type AS ENUM ('Birthday', 'Wedding', 'Debut', 'Corporate');
CREATE TYPE public.media_kind AS ENUM ('image', 'video');
CREATE TYPE public.media_source AS ENUM ('upload', 'sample');
CREATE TYPE public.document_extraction_status AS ENUM ('pending', 'complete', 'needs_review', 'failed');
CREATE TYPE public.inquiry_feasibility_type AS ENUM ('date_and_crew', 'venue_and_setup', 'services');
CREATE TYPE public.inquiry_feasibility_status AS ENUM ('unchecked', 'works', 'issue');
CREATE TYPE public.inquiry_consultation_type AS ENUM ('call', 'visit');
CREATE TYPE public.inquiry_consultation_status AS ENUM ('scheduled', 'cancelled', 'completed');
CREATE TYPE public.ai_tool_call_status AS ENUM ('started', 'succeeded', 'failed');
CREATE TYPE public.background_job_status AS ENUM ('pending', 'running', 'completed', 'failed');
CREATE TYPE public.subscription_payment_status AS ENUM ('pending', 'paid', 'expired', 'canceled');
CREATE TYPE public.ai_agent_personality AS ENUM ('professional', 'friendly', 'warm_concise');

ALTER TABLE public.users
  DROP CONSTRAINT users_role_check,
  ALTER COLUMN role DROP DEFAULT,
  ALTER COLUMN role TYPE public.user_role USING role::public.user_role,
  ALTER COLUMN role SET DEFAULT 'customer';

DROP INDEX public.organizer_memberships_one_owner_per_organizer_idx,
  public.organizer_memberships_one_pending_owner_per_user_idx;
ALTER TABLE public.organizer_memberships
  DROP CONSTRAINT organizer_memberships_role_check,
  DROP CONSTRAINT organizer_memberships_owner_activation_check,
  ALTER COLUMN role TYPE public.organizer_membership_role USING role::public.organizer_membership_role,
  ADD CONSTRAINT organizer_memberships_owner_activation_check CHECK (role = 'owner' OR activated_at IS NULL);
CREATE UNIQUE INDEX organizer_memberships_one_owner_per_organizer_idx
  ON public.organizer_memberships (organizer_id) WHERE role = 'owner';
CREATE UNIQUE INDEX organizer_memberships_one_pending_owner_per_user_idx
  ON public.organizer_memberships (user_id) WHERE role = 'owner' AND activated_at IS NULL;

DROP TRIGGER messages_validate_reply ON public.messages;
ALTER TABLE public.messages
  DROP CONSTRAINT messages_sender_role_check,
  DROP CONSTRAINT messages_sender_role_matches_id_check,
  DROP CONSTRAINT messages_assistant_catalog_browse_check,
  DROP CONSTRAINT messages_assistant_catalog_recommendations_check,
  DROP CONSTRAINT messages_assistant_suggested_replies_check,
  DROP CONSTRAINT messages_inquiry_reply_role_check,
  DROP CONSTRAINT messages_milestone_actor,
  ALTER COLUMN sender_role DROP DEFAULT,
  ALTER COLUMN sender_role TYPE public.message_sender_role USING sender_role::public.message_sender_role,
  ALTER COLUMN sender_role SET DEFAULT 'customer',
  ADD CONSTRAINT messages_sender_role_matches_id_check CHECK (
    (sender_role = 'assistant' AND sender_id IS NULL AND NOT guest_origin)
    OR (sender_role IN ('customer', 'admin') AND sender_id IS NOT NULL AND NOT guest_origin)
    OR (sender_role = 'customer' AND sender_id IS NULL AND guest_origin)
  ),
  ADD CONSTRAINT messages_assistant_catalog_browse_check CHECK (
    catalog_browse IS NULL OR (sender_role = 'assistant' AND quotation_id IS NULL
      AND catalog_browse IN ('["packages"]'::jsonb, '["services"]'::jsonb, '["packages", "services"]'::jsonb))
  ),
  ADD CONSTRAINT messages_assistant_catalog_recommendations_check CHECK (
    catalog_recommendations IS NULL OR (sender_role = 'assistant' AND quotation_id IS NULL
      AND CASE WHEN jsonb_typeof(catalog_recommendations) = 'array'
        THEN jsonb_array_length(catalog_recommendations) BETWEEN 1 AND 5 ELSE false END)
  ),
  ADD CONSTRAINT messages_assistant_suggested_replies_check CHECK (
    suggested_replies IS NULL OR (sender_role = 'assistant' AND quotation_id IS NULL
      AND CASE WHEN jsonb_typeof(suggested_replies) = 'array'
        THEN jsonb_array_length(suggested_replies) <= 3
          AND NOT jsonb_path_exists(suggested_replies, '$[*] ? (@.type() != "string")') ELSE false END)
  ),
  ADD CONSTRAINT messages_inquiry_reply_role_check CHECK (
    (inquiry_reply IS NULL AND shared_catalog IS NULL)
    OR (sender_role = 'admin' AND quotation_id IS NULL AND inquiry_milestone IS NULL)
  ),
  ADD CONSTRAINT messages_milestone_actor CHECK (
    inquiry_milestone IS NULL OR (sender_role = 'admin' AND quotation_id IS NULL)
  );
CREATE TRIGGER messages_validate_reply BEFORE INSERT OR UPDATE OF reply_to_message_id, sender_role, conversation_id
  ON public.messages FOR EACH ROW EXECUTE FUNCTION public.validate_message_reply();

ALTER TABLE public.notifications
  DROP CONSTRAINT notifications_type_check,
  ALTER COLUMN type TYPE public.notification_type USING type::public.notification_type;

DROP INDEX public.packages_name_lower_key;
ALTER TABLE public.packages
  DROP CONSTRAINT packages_type_owner_check,
  DROP CONSTRAINT packages_event_type_check,
  ALTER COLUMN package_type DROP DEFAULT,
  ALTER COLUMN package_type TYPE public.package_type USING package_type::public.package_type,
  ALTER COLUMN package_type SET DEFAULT 'catalog',
  ALTER COLUMN event_type TYPE public.catalog_event_type USING event_type::public.catalog_event_type,
  ADD CONSTRAINT packages_type_owner_check CHECK (
    (package_type = 'catalog' AND custom_for_booking_request_id IS NULL AND published_at IS NOT NULL)
    OR (package_type = 'custom' AND custom_for_booking_request_id IS NOT NULL AND published_at IS NULL)
  );
CREATE UNIQUE INDEX packages_name_lower_key ON public.packages (organizer_id, lower(name)) WHERE package_type = 'catalog';
ALTER TABLE public.services
  DROP CONSTRAINT services_event_type_check,
  ALTER COLUMN event_type TYPE public.catalog_event_type USING event_type::public.catalog_event_type;

ALTER TABLE public.media_assets
  DROP CONSTRAINT media_assets_kind_check,
  DROP CONSTRAINT media_assets_source_check,
  DROP CONSTRAINT media_assets_source,
  ALTER COLUMN kind TYPE public.media_kind USING kind::public.media_kind,
  ALTER COLUMN source TYPE public.media_source USING source::public.media_source,
  ADD CONSTRAINT media_assets_source CHECK (
    (source = 'upload' AND storage_key IS NOT NULL AND url IS NULL
      AND mime_type IS NOT NULL AND byte_size IS NOT NULL AND byte_size > 0
      AND ((kind = 'image' AND byte_size <= 10485760) OR (kind = 'video' AND byte_size <= 26214400)))
    OR (source = 'sample' AND kind = 'image' AND url IS NOT NULL
      AND url IN ('/images/wedding.jpg', '/images/dinner.jpg', '/images/dessert.jpg', '/images/hero.jpg',
        '/images/catalog-greenery.jpg', '/images/catalog-birthday.jpg', '/images/catalog-conference.jpg',
        '/images/catalog-dj.jpg', '/images/catalog-coastal.jpg', '/images/catalog-ballroom.jpg')
      AND storage_key IS NULL AND byte_size IS NULL)
  );

ALTER TABLE public.supporting_documents
  DROP CONSTRAINT supporting_documents_extraction_check,
  ALTER COLUMN extraction_status DROP DEFAULT,
  ALTER COLUMN extraction_status TYPE public.document_extraction_status USING extraction_status::public.document_extraction_status,
  ALTER COLUMN extraction_status SET DEFAULT 'pending',
  ADD CONSTRAINT supporting_documents_extraction_check CHECK (
    (page_count IS NULL OR page_count >= 1)
    AND (extraction_status <> 'complete' OR (page_count IS NOT NULL AND cardinality(unreadable_pages) = 0 AND extraction_error_code IS NULL))
    AND (extraction_status <> 'needs_review' OR (page_count IS NOT NULL AND cardinality(unreadable_pages) > 0))
  );

ALTER TABLE public.inquiry_feasibility_checks
  DROP CONSTRAINT inquiry_feasibility_checks_status_check,
  DROP CONSTRAINT inquiry_feasibility_checks_check1,
  ALTER COLUMN check_type TYPE public.inquiry_feasibility_type USING check_type::public.inquiry_feasibility_type,
  ALTER COLUMN status DROP DEFAULT,
  ALTER COLUMN status TYPE public.inquiry_feasibility_status USING status::public.inquiry_feasibility_status,
  ALTER COLUMN status SET DEFAULT 'unchecked',
  ADD CONSTRAINT inquiry_feasibility_checks_check1 CHECK (
    CASE WHEN status = 'unchecked' THEN NOT is_stale ELSE checked_by IS NOT NULL END
  );

ALTER TABLE public.inquiry_consultations
  DROP CONSTRAINT inquiry_consultations_type_check,
  DROP CONSTRAINT inquiry_consultations_status_check,
  ALTER COLUMN type TYPE public.inquiry_consultation_type USING type::public.inquiry_consultation_type,
  ALTER COLUMN status DROP DEFAULT,
  ALTER COLUMN status TYPE public.inquiry_consultation_status USING status::public.inquiry_consultation_status,
  ALTER COLUMN status SET DEFAULT 'scheduled';

ALTER TABLE public.ai_tool_calls
  DROP CONSTRAINT ai_tool_calls_status_check,
  DROP CONSTRAINT ai_tool_calls_state_check,
  ALTER COLUMN status DROP DEFAULT,
  ALTER COLUMN status TYPE public.ai_tool_call_status USING status::public.ai_tool_call_status,
  ALTER COLUMN status SET DEFAULT 'started',
  ADD CONSTRAINT ai_tool_calls_state_check CHECK (
    (status = 'started' AND completed_at IS NULL AND error_code IS NULL AND output IS NULL)
    OR (status = 'succeeded' AND completed_at IS NOT NULL AND error_code IS NULL)
    OR (status = 'failed' AND completed_at IS NOT NULL AND output IS NULL)
  );

DROP INDEX public.background_jobs_pending_type_dedupe_key_key;
ALTER TABLE public.background_jobs
  DROP CONSTRAINT background_jobs_status_check,
  DROP CONSTRAINT background_jobs_completion_check,
  DROP CONSTRAINT background_jobs_lease_check,
  ALTER COLUMN status DROP DEFAULT,
  ALTER COLUMN status TYPE public.background_job_status USING status::public.background_job_status,
  ALTER COLUMN status SET DEFAULT 'pending',
  ADD CONSTRAINT background_jobs_completion_check CHECK (
    (status IN ('pending', 'running') AND completed_at IS NULL)
    OR (status IN ('completed', 'failed') AND completed_at IS NOT NULL)
  ),
  ADD CONSTRAINT background_jobs_lease_check CHECK (
    (status = 'running' AND lease_token IS NOT NULL AND lease_expires_at IS NOT NULL)
    OR (status <> 'running' AND lease_token IS NULL AND lease_expires_at IS NULL)
  );
CREATE UNIQUE INDEX background_jobs_pending_type_dedupe_key_key
  ON public.background_jobs (organizer_id, type, dedupe_key) WHERE status = 'pending' AND dedupe_key IS NOT NULL;

DROP INDEX public.organizer_subscription_payments_one_pending_key;
DROP TRIGGER organizer_subscription_payment_price_immutable ON public.organizer_subscription_payments;
ALTER TABLE public.organizer_subscription_payments
  DROP CONSTRAINT organizer_subscription_payments_status_check,
  ALTER COLUMN status TYPE public.subscription_payment_status USING status::public.subscription_payment_status,
  ALTER COLUMN currency TYPE public.currency_code USING currency::public.currency_code;
CREATE UNIQUE INDEX organizer_subscription_payments_one_pending_key
  ON public.organizer_subscription_payments (subscription_id) WHERE status = 'pending';
CREATE TRIGGER organizer_subscription_payment_price_immutable BEFORE UPDATE OF plan_code, amount_centavos, currency
  ON public.organizer_subscription_payments FOR EACH ROW EXECUTE FUNCTION public.protect_organizer_subscription_payment_price();

ALTER TABLE public.ai_agent_settings
  DROP CONSTRAINT ai_agent_settings_personality_check,
  ALTER COLUMN personality DROP DEFAULT,
  ALTER COLUMN personality TYPE public.ai_agent_personality USING personality::public.ai_agent_personality,
  ALTER COLUMN personality SET DEFAULT 'warm_concise';

-- The server checks API authorization. Direct client access stays closed even when
-- Supabase default grants are present on newly created public objects.
DO $$
DECLARE
  target_table text;
  client_role text;
  target_function text;
BEGIN
  FOREACH target_table IN ARRAY ARRAY['booking_requests', 'event_days', 'event_days_venue',
      'event_days_package', 'event_days_services', 'event_days_quotations',
      'event_days_quotations_items', 'event_days_quotation_reviews', 'inquiry_event_briefs'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', target_table);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', target_table);
    FOREACH client_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT FROM pg_roles WHERE rolname = client_role) THEN
        EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I', target_table, client_role);
      END IF;
    END LOOP;
  END LOOP;
  FOREACH target_function IN ARRAY ARRAY['keep_organizer_identity()', 'enforce_event_day_schedule()',
      'recheck_event_day_time_zone()', 'check_day_catalog_scope(uuid, uuid, uuid, uuid)',
      'enforce_event_day_selection_scope()', 'enforce_day_quotation_history()',
      'enforce_day_quotation_item_history()', 'is_active_organizer_manager(uuid, uuid)',
      'enforce_day_quotation_review_history()', 'enforce_day_quotation_message()',
      'keep_quotation_conversation_booking()', 'enforce_day_confirmation()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', target_function);
    FOREACH client_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT FROM pg_roles WHERE rolname = client_role) THEN
        EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM %I', target_function, client_role);
      END IF;
    END LOOP;
  END LOOP;
END $$;

COMMIT;
