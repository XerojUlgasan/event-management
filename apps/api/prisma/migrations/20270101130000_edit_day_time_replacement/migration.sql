-- A confirmed schedule is replaced when its date or either time changes.
ALTER TABLE public.event_day_change_requests
  DROP CONSTRAINT day_change_replacement_check,
  ADD CONSTRAINT day_change_replacement_check CHECK (
    (replacement_day_id IS NOT NULL) =
      (status::text = 'approved' AND (kind::text = 'reschedule' OR
        (kind::text = 'edit_day' AND (
          payload->'before'->>'date' IS DISTINCT FROM payload->'after'->>'date' OR
          payload->'before'->>'startsAt' IS DISTINCT FROM payload->'after'->>'startsAt' OR
          payload->'before'->>'endsAt' IS DISTINCT FROM payload->'after'->>'endsAt'
        ))))
    AND replacement_day_id IS DISTINCT FROM event_day_id
  );
