ALTER TABLE quotations ADD COLUMN event_scope jsonb;
ALTER TABLE quotations ADD CONSTRAINT quotations_booking_id_id_key UNIQUE (booking_request_id, id);

CREATE TABLE organizer_confirmation_rules (
  organizer_id uuid PRIMARY KEY REFERENCES organizers(id) ON DELETE CASCADE,
  revision uuid NOT NULL DEFAULT gen_random_uuid(),
  authority text CHECK (authority IN ('owner', 'owner_or_admin')),
  evidence_prompt text CHECK (length(trim(evidence_prompt)) BETWEEN 1 AND 500),
  updated_by uuid NOT NULL REFERENCES users(id),
  updated_at timestamptz(6) NOT NULL DEFAULT now(),
  CHECK ((authority IS NULL) = (evidence_prompt IS NULL))
);

CREATE TABLE inquiry_event_briefs (
  booking_request_id uuid PRIMARY KEY,
  organizer_id uuid NOT NULL,
  quotation_id uuid NOT NULL,
  confirmed_by uuid NOT NULL REFERENCES users(id),
  confirmed_at timestamptz(6) NOT NULL DEFAULT now(),
  rule_snapshot jsonb NOT NULL,
  evidence text NOT NULL CHECK (length(trim(evidence)) BETWEEN 1 AND 2000),
  tasks jsonb NOT NULL DEFAULT '[]',
  FOREIGN KEY (organizer_id, booking_request_id) REFERENCES booking_requests(organizer_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (booking_request_id, quotation_id) REFERENCES quotations(booking_request_id, id) ON DELETE RESTRICT
);
CREATE INDEX inquiry_event_briefs_organizer_idx ON inquiry_event_briefs(organizer_id, confirmed_at DESC);
ALTER TABLE inquiry_event_briefs ENABLE ROW LEVEL SECURITY;
ALTER TABLE organizer_confirmation_rules ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON inquiry_event_briefs, organizer_confirmation_rules FROM PUBLIC;
DO $$
DECLARE client_role text;
BEGIN
  FOREACH client_role IN ARRAY ARRAY['anon','authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = client_role) THEN
      EXECUTE format('REVOKE ALL ON inquiry_event_briefs, organizer_confirmation_rules FROM %I', client_role);
    END IF;
  END LOOP;
END $$;
