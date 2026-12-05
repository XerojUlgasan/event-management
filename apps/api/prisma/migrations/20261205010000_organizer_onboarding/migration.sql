BEGIN;

ALTER TABLE organizers ADD COLUMN published_at TIMESTAMPTZ(6);
UPDATE organizers SET published_at = CURRENT_TIMESTAMP;

CREATE TABLE organizer_onboardings (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE ON UPDATE NO ACTION,
  organizer_id UUID NOT NULL UNIQUE REFERENCES organizers(id) ON DELETE RESTRICT ON UPDATE NO ACTION,
  business_named_at TIMESTAMPTZ(6)
);

ALTER TABLE organizer_onboardings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE organizer_onboardings FROM PUBLIC;

DO $$
DECLARE client_role text;
BEGIN
  FOREACH client_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = client_role) THEN
      EXECUTE format('REVOKE ALL ON TABLE public.organizer_onboardings FROM %I', client_role);
    END IF;
  END LOOP;
END $$;

COMMIT;
