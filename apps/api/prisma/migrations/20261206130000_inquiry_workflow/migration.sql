-- Private sales workflow. Submitted inquiries without a row are open with no follow-up.
CREATE TABLE inquiry_workflows (
  booking_request_id uuid PRIMARY KEY,
  organizer_id uuid NOT NULL,
  closed_at timestamptz(6),
  confirmed_at timestamptz(6),
  follow_up_action text,
  follow_up_due_on date,
  follow_up_time_zone text,
  FOREIGN KEY (organizer_id, booking_request_id) REFERENCES booking_requests(organizer_id, id) ON DELETE CASCADE,
  CHECK (closed_at IS NULL OR confirmed_at IS NULL),
  CHECK ((follow_up_action IS NULL) = (follow_up_due_on IS NULL)),
  CHECK ((follow_up_action IS NULL) = (follow_up_time_zone IS NULL))
);
CREATE INDEX inquiry_workflows_due_idx ON inquiry_workflows(organizer_id, follow_up_due_on)
  WHERE follow_up_due_on IS NOT NULL AND closed_at IS NULL AND confirmed_at IS NULL;
ALTER TABLE inquiry_workflows ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON inquiry_workflows FROM PUBLIC;
DO $$
DECLARE client_role text;
BEGIN
  FOREACH client_role IN ARRAY ARRAY['anon','authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = client_role) THEN
      EXECUTE format('REVOKE ALL ON inquiry_workflows FROM %I', client_role);
    END IF;
  END LOOP;
END $$;
