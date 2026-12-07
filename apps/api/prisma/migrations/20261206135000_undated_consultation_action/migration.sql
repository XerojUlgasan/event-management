-- An outstanding consultation action can be carried to the event before a due date is known.
ALTER TABLE inquiry_workflows DROP CONSTRAINT inquiry_workflows_check1;
ALTER TABLE inquiry_workflows ADD CONSTRAINT inquiry_workflows_due_requires_action
  CHECK (follow_up_due_on IS NULL OR follow_up_action IS NOT NULL);

-- Recover the last outstanding action when an earlier version recorded it only in history.
WITH last_action AS (
  SELECT DISTINCT ON (booking_request_id) booking_request_id, request->'action' AS action
  FROM inquiry_workflow_history
  WHERE request->'action'->>'kind' IN ('record_consultation_outcome','close','set_follow_up','complete_follow_up')
  ORDER BY booking_request_id, revision DESC
)
UPDATE inquiry_workflows w
SET follow_up_action = h.action->>'nextAction',
    follow_up_time_zone = COALESCE(w.consultation->>'timeZone', b.time_zone, 'Asia/Manila')
FROM last_action h JOIN booking_requests b ON b.id = h.booking_request_id
WHERE w.booking_request_id = h.booking_request_id
  AND w.closed_at IS NULL AND w.confirmed_at IS NULL AND w.follow_up_action IS NULL
  AND b.status NOT IN ('cancelled','declined')
  AND h.action->>'kind' = 'record_consultation_outcome'
  AND h.action->>'dueOn' IS NULL AND h.action->>'nextAction' IS NOT NULL;
