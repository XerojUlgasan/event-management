BEGIN;

-- Development cutover. Existing bookings need the previous schema and data.
LOCK TABLE booking_requests IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT FROM booking_requests) THEN
    RAISE EXCEPTION 'Event day management requires a clean booking database';
  END IF;
END $$;

ALTER TABLE booking_requests
  ADD COLUMN dates_are_alternatives boolean NOT NULL DEFAULT false,
  DROP CONSTRAINT booking_requests_agreed_details_check,
  ADD CONSTRAINT booking_requests_agreed_details_check CHECK (
    jsonb_typeof(agreed_details) = 'object'
    AND agreed_details - ARRAY['guestCount', 'commitments', 'packageName', 'budget'] = '{}'
    AND (agreed_details->>'guestCount' IS NULL OR (
      jsonb_typeof(agreed_details->'guestCount') = 'number'
      AND agreed_details->>'guestCount' ~ '^[1-9][0-9]*$'
    ))
  );

DROP TRIGGER event_days_links ON event_days;

ALTER TABLE event_days
  DROP CONSTRAINT event_days_request_same_booking_fkey,
  DROP CONSTRAINT event_days_request_link_check,
  DROP COLUMN requested_event_day_id,
  DROP CONSTRAINT event_days_status_check,
  DROP CONSTRAINT event_days_times_check,
  ADD COLUMN venue_organizer_id uuid,
  ADD COLUMN venue_id uuid,
  ADD COLUMN venue_name text,
  ADD COLUMN venue_details text,
  ADD COLUMN setup text,
  ADD CONSTRAINT event_days_status_check CHECK (
    status IN ('requested', 'scheduled', 'cancelled', 'moved', 'postponed')
  ),
  ADD CONSTRAINT event_days_times_check CHECK (
    status = 'requested' OR (starts_at IS NOT NULL AND ends_at IS NOT NULL)
  ),
  ADD CONSTRAINT event_days_venue_booking_fkey
    FOREIGN KEY (venue_organizer_id, booking_request_id)
    REFERENCES booking_requests(organizer_id, id) ON DELETE RESTRICT,
  ADD CONSTRAINT event_days_venue_fkey
    FOREIGN KEY (venue_organizer_id, venue_id)
    REFERENCES venues(organizer_id, id) ON DELETE RESTRICT,
  ADD CONSTRAINT event_days_venue_check CHECK (
    (venue_id IS NULL) = (venue_organizer_id IS NULL)
    AND (venue_id IS NULL OR venue_name IS NOT NULL)
  );

CREATE INDEX event_days_venue_organizer_id_venue_id_idx
  ON event_days(venue_organizer_id, venue_id);

CREATE OR REPLACE FUNCTION enforce_event_day_links() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (
    OLD.booking_request_id <> NEW.booking_request_id
    OR (OLD.status <> 'requested' AND NEW.status = 'requested')
  ) THEN
    RAISE EXCEPTION 'An event day cannot change its booking or return to planning' USING ERRCODE = '23514';
  END IF;
  IF NEW.replacement_event_day_id IS NOT NULL AND EXISTS (
    SELECT FROM public.event_days
    WHERE id = NEW.replacement_event_day_id AND status = 'requested'
  ) THEN
    RAISE EXCEPTION 'A replacement must be an operational day' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER event_days_links
  AFTER INSERT OR UPDATE OF booking_request_id, status, replacement_event_day_id ON event_days
  FOR EACH ROW EXECUTE FUNCTION enforce_event_day_links();

ALTER TABLE event_services
  DROP CONSTRAINT event_services_booking_request_id_service_id_key,
  ADD COLUMN event_day_id uuid,
  ADD CONSTRAINT event_services_day_booking_fkey
    FOREIGN KEY (event_day_id, booking_request_id)
    REFERENCES event_days(id, booking_request_id) ON DELETE CASCADE,
  ADD CONSTRAINT event_services_event_day_id_service_id_key
    UNIQUE (event_day_id, service_id),
  ADD CONSTRAINT event_services_offer_level_check
    CHECK (event_day_id IS NULL OR offer IS NULL);

DROP INDEX event_services_custom_name_key;
CREATE UNIQUE INDEX event_services_day_custom_name_key
  ON event_services(event_day_id, lower(trim(service_name)))
  WHERE event_day_id IS NOT NULL AND service_id IS NULL;
CREATE UNIQUE INDEX event_services_unassigned_catalog_key
  ON event_services(booking_request_id, service_id)
  WHERE event_day_id IS NULL AND service_id IS NOT NULL;
CREATE UNIQUE INDEX event_services_unassigned_custom_key
  ON event_services(booking_request_id, lower(trim(service_name)))
  WHERE event_day_id IS NULL AND service_id IS NULL;
CREATE INDEX event_services_booking_request_id_idx
  ON event_services(booking_request_id);

ALTER TABLE inquiry_feasibility_checks
  DROP CONSTRAINT inquiry_feasibility_checks_booking_request_id_check_type_key,
  DROP CONSTRAINT inquiry_feasibility_checks_check_type_check,
  ADD COLUMN event_day_id uuid,
  ADD CONSTRAINT inquiry_feasibility_checks_day_booking_fkey
    FOREIGN KEY (event_day_id, booking_request_id)
    REFERENCES event_days(id, booking_request_id) ON DELETE CASCADE,
  ADD CONSTRAINT inquiry_feasibility_checks_event_day_id_check_type_key
    UNIQUE (event_day_id, check_type),
  ADD CONSTRAINT inquiry_feasibility_checks_scope_check CHECK (
    (check_type = 'budget' AND event_day_id IS NULL)
    OR (check_type IN ('date_and_crew', 'venue_and_setup', 'services') AND event_day_id IS NOT NULL)
  );

CREATE UNIQUE INDEX inquiry_feasibility_checks_booking_budget_key
  ON inquiry_feasibility_checks(booking_request_id) WHERE event_day_id IS NULL;
CREATE INDEX inquiry_feasibility_checks_booking_request_id_idx
  ON inquiry_feasibility_checks(booking_request_id);

COMMIT;
