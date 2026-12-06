ALTER TABLE inquiry_workflows
  ADD COLUMN revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0),
  ADD COLUMN agreed_scope jsonb,
  ADD COLUMN feasibility_checks jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN consultation jsonb,
  ADD CONSTRAINT inquiry_workflows_organizer_booking_key UNIQUE (organizer_id, booking_request_id),
  ADD CHECK (agreed_scope IS NULL OR jsonb_typeof(agreed_scope) = 'object'),
  ADD CHECK (jsonb_typeof(feasibility_checks) = 'array'),
  ADD CHECK (consultation IS NULL OR jsonb_typeof(consultation) = 'object');

CREATE TABLE inquiry_workflow_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organizer_id uuid NOT NULL,
  booking_request_id uuid NOT NULL,
  actor_id uuid REFERENCES users(id) ON DELETE SET NULL,
  request_id uuid NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  request jsonb NOT NULL CHECK (jsonb_typeof(request) = 'object'),
  summary text NOT NULL,
  note text,
  scope jsonb NOT NULL CHECK (jsonb_typeof(scope) = 'array'),
  created_at timestamptz(6) NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (organizer_id, booking_request_id)
    REFERENCES inquiry_workflows(organizer_id, booking_request_id) ON DELETE CASCADE,
  UNIQUE (booking_request_id, revision),
  UNIQUE (booking_request_id, request_id)
);

ALTER TABLE inquiry_workflow_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON inquiry_workflow_history FROM PUBLIC;
DO $$
DECLARE client_role text;
BEGIN
  FOREACH client_role IN ARRAY ARRAY['anon','authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = client_role) THEN
      EXECUTE format('REVOKE ALL ON inquiry_workflow_history FROM %I', client_role);
    END IF;
  END LOOP;
END $$;
