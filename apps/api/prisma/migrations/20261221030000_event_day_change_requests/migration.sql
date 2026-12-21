BEGIN;

CREATE TYPE public.event_day_change_kind AS ENUM ('cancel', 'reschedule');
CREATE TYPE public.event_day_change_status AS ENUM ('pending', 'approved', 'declined');

CREATE TABLE public.event_day_change_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_request_id uuid NOT NULL,
  event_day_id uuid NOT NULL,
  source_day_updated_at timestamptz NOT NULL,
  kind public.event_day_change_kind NOT NULL,
  proposed_date date,
  status public.event_day_change_status NOT NULL DEFAULT 'pending',
  replacement_day_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  decided_by uuid REFERENCES public.users(id) ON DELETE RESTRICT,
  CONSTRAINT day_change_source_fkey FOREIGN KEY (event_day_id, booking_request_id)
    REFERENCES public.event_days(id, booking_request_id) ON DELETE RESTRICT,
  CONSTRAINT day_change_replacement_fkey FOREIGN KEY (replacement_day_id, booking_request_id)
    REFERENCES public.event_days(id, booking_request_id) ON DELETE RESTRICT,
  CONSTRAINT day_change_proposal_check CHECK ((kind = 'reschedule') = (proposed_date IS NOT NULL)),
  CONSTRAINT day_change_decision_check CHECK (
    (status = 'pending' AND decided_at IS NULL AND decided_by IS NULL)
    OR (status <> 'pending' AND decided_at IS NOT NULL AND decided_by IS NOT NULL)
  ),
  CONSTRAINT day_change_replacement_check CHECK (
    (status = 'approved' AND kind = 'reschedule') = (replacement_day_id IS NOT NULL)
    AND replacement_day_id IS DISTINCT FROM event_day_id
  )
);

CREATE UNIQUE INDEX event_day_change_one_pending
  ON public.event_day_change_requests (event_day_id) WHERE status = 'pending';
CREATE INDEX event_day_change_booking_idx
  ON public.event_day_change_requests (booking_request_id, created_at, id);

ALTER TABLE public.event_day_change_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.event_day_change_requests FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON public.event_day_change_requests FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON public.event_day_change_requests FROM authenticated;
  END IF;
END
$$;

COMMIT;
