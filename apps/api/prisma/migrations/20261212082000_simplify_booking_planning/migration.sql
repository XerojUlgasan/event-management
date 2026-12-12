BEGIN;

-- This cutover is for a clean installation. Never discard existing requests.
LOCK TABLE booking_requests IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT FROM booking_requests) THEN
    RAISE EXCEPTION 'Booking planning requires a clean database';
  END IF;
END $$;

ALTER TABLE booking_requests
  DROP CONSTRAINT booking_requests_submitted_fields_check,
  DROP CONSTRAINT booking_requests_inquiry_details_object,
  DROP COLUMN budget,
  DROP COLUMN contact_name,
  DROP COLUMN duration_mode,
  DROP COLUMN ends_at,
  DROP COLUMN estimated_duration,
  DROP COLUMN estimated_duration_days,
  DROP COLUMN guest_count,
  DROP COLUMN out_of_range,
  DROP COLUMN phone_number,
  DROP COLUMN preferred_date,
  DROP COLUMN preferred_venue_location,
  DROP COLUMN requested_days,
  DROP COLUMN requested_services,
  DROP COLUMN special_requests,
  DROP COLUMN starts_at,
  ALTER COLUMN inquiry_details SET NOT NULL,
  ALTER COLUMN inquiry_details SET DEFAULT '{}',
  ADD COLUMN agreed_details jsonb NOT NULL DEFAULT '{}';

-- Drafts may omit any contact field. The shared contracts validate the full document.
ALTER TABLE booking_requests
  ADD CONSTRAINT booking_requests_inquiry_details_check CHECK (
    jsonb_typeof(inquiry_details) = 'object'
    AND NOT inquiry_details ?| ARRAY['services','requestedServices','requestedDays']
    AND (inquiry_details->>'guestCount' IS NULL OR (
      jsonb_typeof(inquiry_details->'guestCount') = 'number'
      AND inquiry_details->>'guestCount' ~ '^[1-9][0-9]*$'
    ))
  ),
  ADD CONSTRAINT booking_requests_agreed_details_check CHECK (
    jsonb_typeof(agreed_details) = 'object'
    AND agreed_details - ARRAY['eventDate','startTime','endTime','timeZone','venue','guestCount',
      'setupWindow','commitments','packageName','services','budget'] = '{}'
    AND (agreed_details->>'guestCount' IS NULL OR (
      jsonb_typeof(agreed_details->'guestCount') = 'number'
      AND agreed_details->>'guestCount' ~ '^[1-9][0-9]*$'
    ))
  ),
  ADD CONSTRAINT booking_requests_submitted_fields_check CHECK (
    submitted_at IS NULL OR (
      customer_id IS NOT NULL
      AND NULLIF(trim(event_type), '') IS NOT NULL
      AND NULLIF(trim(time_zone), '') IS NOT NULL
      AND jsonb_typeof(inquiry_details #> '{contact,name}') = 'string'
      AND NULLIF(trim(inquiry_details #>> '{contact,name}'), '') IS NOT NULL
      AND jsonb_typeof(inquiry_details #> '{contact,phoneNumber}') = 'string'
      AND NULLIF(trim(inquiry_details #>> '{contact,phoneNumber}'), '') IS NOT NULL
    )
  );

ALTER TABLE inquiry_workflows DROP CONSTRAINT inquiry_workflows_details_check;
ALTER TABLE inquiry_workflows ADD CONSTRAINT inquiry_workflows_details_check CHECK (
  jsonb_typeof(details) = 'object'
  AND NOT details ?| ARRAY['agreedScope','feasibilityChecks','consultation']
  AND (COALESCE(jsonb_typeof(details->'quotationDraft'), 'null') = 'null' OR (
    jsonb_typeof(details->'quotationDraft') = 'object'
    AND COALESCE(pg_input_is_valid(details #>> '{quotationDraft,revision}', 'uuid'), false)
  ))
);

-- Keep the existing replacement chain, booking FK, time range, and RLS.
ALTER TABLE events_day RENAME TO event_days;
ALTER TABLE event_days RENAME CONSTRAINT events_day_pkey TO event_days_pkey;
ALTER TABLE event_days RENAME CONSTRAINT events_day_booking_request_id_fkey TO event_days_booking_request_id_fkey;
ALTER TABLE event_days RENAME CONSTRAINT events_day_replacement_same_booking_fkey TO event_days_replacement_same_booking_fkey;
ALTER TABLE event_days RENAME CONSTRAINT events_day_replacement_status_check TO event_days_replacement_status_check;
ALTER TABLE event_days RENAME CONSTRAINT events_day_replacement_not_self_check TO event_days_replacement_not_self_check;
ALTER TABLE event_days RENAME CONSTRAINT events_day_time_range_check TO event_days_time_range_check;
ALTER INDEX events_day_booking_request_id_day_idx RENAME TO event_days_booking_request_id_day_idx;
ALTER INDEX events_day_id_booking_request_id_key RENAME TO event_days_id_booking_request_id_key;
ALTER INDEX events_day_replacement_event_day_id_booking_request_id_idx RENAME TO event_days_replacement_event_day_id_booking_request_id_idx;

ALTER TABLE event_days
  ALTER COLUMN starts_at DROP NOT NULL,
  ALTER COLUMN ends_at DROP NOT NULL,
  ALTER COLUMN status SET DEFAULT 'requested',
  ADD COLUMN requested_event_day_id uuid,
  DROP CONSTRAINT events_day_status_check,
  ADD CONSTRAINT event_days_status_check CHECK (status IN ('requested','scheduled','cancelled','moved')),
  ADD CONSTRAINT event_days_times_check CHECK (
    (starts_at IS NOT NULL AND ends_at IS NOT NULL)
    OR (status = 'requested' AND starts_at IS NULL AND ends_at IS NULL)
  ),
  ADD CONSTRAINT event_days_request_same_booking_fkey
    FOREIGN KEY (requested_event_day_id, booking_request_id)
    REFERENCES event_days(id, booking_request_id) ON DELETE RESTRICT,
  ADD CONSTRAINT event_days_request_link_check CHECK (
    requested_event_day_id IS NULL OR (status <> 'requested' AND requested_event_day_id <> id)
  );

CREATE UNIQUE INDEX event_days_requested_date_key ON event_days(booking_request_id, day)
  WHERE status = 'requested';
-- The same-booking FK fixes the booking for each request, so only one first schedule can link it.
CREATE UNIQUE INDEX event_days_requested_event_day_id_booking_request_id_key
  ON event_days(requested_event_day_id, booking_request_id);

-- A request and its first schedule remain separate even after moves and cancellations.
CREATE FUNCTION enforce_event_day_links() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (
    (OLD.status = 'requested') <> (NEW.status = 'requested')
    OR OLD.requested_event_day_id IS DISTINCT FROM NEW.requested_event_day_id
  ) THEN
    RAISE EXCEPTION 'An event day cannot change its request identity' USING ERRCODE = '23514';
  END IF;
  IF NEW.requested_event_day_id IS NOT NULL AND EXISTS (
    SELECT FROM public.event_days WHERE id = NEW.requested_event_day_id AND status <> 'requested'
  ) THEN
    RAISE EXCEPTION 'The first schedule must reference a requested day' USING ERRCODE = '23514';
  END IF;
  IF NEW.replacement_event_day_id IS NOT NULL AND EXISTS (
    SELECT FROM public.event_days WHERE id = NEW.replacement_event_day_id
      AND (status = 'requested' OR requested_event_day_id IS NOT NULL)
  ) THEN
    RAISE EXCEPTION 'A replacement cannot be a request or its first schedule' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER event_days_links
  AFTER INSERT OR UPDATE OF status, requested_event_day_id, replacement_event_day_id ON event_days
  FOR EACH ROW EXECUTE FUNCTION enforce_event_day_links();

-- The original catalog snapshot and the organizer's offer share the same terms.
-- Only the offer includes totalHours, which can be unknown.
CREATE FUNCTION valid_event_service_pricing(terms jsonb, is_offer boolean) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE STRICT PARALLEL SAFE SET search_path = pg_catalog AS $$
DECLARE
  fields text[] := ARRAY['hourlyRatePesos','fixedPricePesos','includedHours'];
  field text;
BEGIN
  IF is_offer THEN fields := array_append(fields, 'totalHours'); END IF;
  IF jsonb_typeof(terms) <> 'object' OR NOT (terms ?& fields) THEN RETURN false; END IF;
  IF terms - fields <> '{}' OR
     (terms->'fixedPricePesos' = 'null') <> (terms->'includedHours' = 'null')
  THEN RETURN false; END IF;
  FOREACH field IN ARRAY fields LOOP
    IF field <> 'hourlyRatePesos' AND terms->field = 'null' THEN CONTINUE; END IF;
    IF jsonb_typeof(terms->field) <> 'number' OR terms->>field !~ '^[1-9][0-9]*$'
      OR NOT pg_input_is_valid(terms->>field, 'integer')
    THEN RETURN false; END IF;
  END LOOP;
  RETURN true;
END $$;

CREATE UNIQUE INDEX services_organizer_id_id_key ON services(organizer_id, id);
CREATE TABLE event_services (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organizer_id uuid NOT NULL,
  booking_request_id uuid NOT NULL,
  service_id uuid,
  service_name text NOT NULL CHECK (length(trim(service_name)) > 0),
  requested_hours numeric CHECK (requested_hours > 0 AND requested_hours <= 2147483647),
  notes text,
  added_by text NOT NULL CHECK (added_by IN ('customer','organizer')),
  pricing jsonb CHECK (valid_event_service_pricing(pricing, false)),
  offer jsonb CHECK (offer IS NULL OR (service_id IS NOT NULL AND valid_event_service_pricing(offer, true))),
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  updated_at timestamptz(6) NOT NULL DEFAULT now(),
  FOREIGN KEY (organizer_id, booking_request_id) REFERENCES booking_requests(organizer_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organizer_id, service_id) REFERENCES services(organizer_id, id) ON DELETE RESTRICT,
  UNIQUE (booking_request_id, service_id)
);
CREATE UNIQUE INDEX event_services_custom_name_key
  ON event_services(booking_request_id, lower(trim(service_name))) WHERE service_id IS NULL;
CREATE INDEX event_services_service_id_idx ON event_services(service_id);

CREATE TABLE inquiry_feasibility_checks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organizer_id uuid NOT NULL,
  booking_request_id uuid NOT NULL,
  check_type text NOT NULL CHECK (check_type IN ('date_and_crew','venue_and_setup','services_and_budget')),
  status text NOT NULL DEFAULT 'unchecked' CHECK (status IN ('unchecked','works','issue')),
  note text,
  checked_by uuid REFERENCES users(id),
  checked_at timestamptz(6),
  scope_snapshot jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(scope_snapshot) = 'array'),
  is_stale boolean NOT NULL DEFAULT false,
  FOREIGN KEY (organizer_id, booking_request_id) REFERENCES booking_requests(organizer_id, id) ON DELETE CASCADE,
  UNIQUE (booking_request_id, check_type),
  CHECK ((checked_by IS NULL) = (checked_at IS NULL)),
  CHECK (CASE WHEN status = 'unchecked' THEN NOT is_stale ELSE checked_by IS NOT NULL END)
);
CREATE INDEX inquiry_feasibility_checks_organizer_id_status_check_type_idx
  ON inquiry_feasibility_checks(organizer_id, status, check_type);

CREATE TABLE inquiry_consultations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organizer_id uuid NOT NULL,
  booking_request_id uuid NOT NULL,
  type text NOT NULL CHECK (type IN ('call','visit')),
  scheduled_at timestamptz(6) NOT NULL,
  time_zone text NOT NULL CHECK (length(trim(time_zone)) > 0),
  location text NOT NULL CHECK (length(trim(location)) > 0),
  status text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','cancelled','completed')),
  decisions text,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  updated_at timestamptz(6) NOT NULL DEFAULT now(),
  FOREIGN KEY (organizer_id, booking_request_id) REFERENCES booking_requests(organizer_id, id) ON DELETE CASCADE
);
CREATE INDEX inquiry_consultations_booking_request_id_scheduled_at_idx
  ON inquiry_consultations(booking_request_id, scheduled_at);
CREATE INDEX inquiry_consultations_organizer_id_scheduled_at_idx
  ON inquiry_consultations(organizer_id, scheduled_at);

ALTER TABLE event_services ENABLE ROW LEVEL SECURITY;
ALTER TABLE inquiry_feasibility_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE inquiry_consultations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON event_services, inquiry_feasibility_checks, inquiry_consultations FROM PUBLIC;
REVOKE ALL ON FUNCTION enforce_event_day_links(), valid_event_service_pricing(jsonb, boolean) FROM PUBLIC;
DO $$
DECLARE client_role text;
BEGIN
  FOREACH client_role IN ARRAY ARRAY['anon','authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = client_role) THEN
      EXECUTE format('REVOKE ALL ON event_services, inquiry_feasibility_checks, inquiry_consultations FROM %I', client_role);
      EXECUTE format('REVOKE ALL ON FUNCTION enforce_event_day_links(), valid_event_service_pricing(jsonb, boolean) FROM %I', client_role);
    END IF;
  END LOOP;
END $$;

COMMIT;
