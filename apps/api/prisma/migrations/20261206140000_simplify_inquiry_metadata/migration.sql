BEGIN;

-- Lock the source rows for a single, transactional schema cutover.
LOCK TABLE organizers, conversations, inquiry_workflows, inquiry_event_briefs,
  organizer_confirmation_rules, inquiry_workflow_history, audit_events IN ACCESS EXCLUSIVE MODE;

-- The brief keeps the original precision. The old copy went through JavaScript Date.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM inquiry_workflows AS workflow
    LEFT JOIN inquiry_event_briefs AS brief
      ON brief.booking_request_id = workflow.booking_request_id
      AND brief.organizer_id = workflow.organizer_id
    WHERE workflow.confirmed_at IS NOT NULL
      AND (
        brief.booking_request_id IS NULL
        OR date_trunc('milliseconds', workflow.confirmed_at)
          IS DISTINCT FROM date_trunc('milliseconds', brief.confirmed_at)
      )
  ) THEN
    RAISE EXCEPTION 'Inquiry confirmation does not match its event brief';
  END IF;

  IF EXISTS (
    SELECT 1 FROM inquiry_workflows
    WHERE quotation_draft IS NOT NULL
      AND quotation_draft->>'revision' IS DISTINCT FROM quotation_draft_revision::text
  ) THEN
    RAISE EXCEPTION 'Inquiry quotation draft does not match its revision';
  END IF;
END $$;

ALTER TABLE organizers ADD COLUMN confirmation_rule jsonb;
UPDATE organizers AS organizer
SET confirmation_rule = jsonb_build_object(
  'revision', rule.revision,
  'authority', rule.authority,
  'evidencePrompt', rule.evidence_prompt,
  'updatedBy', rule.updated_by,
  'updatedAt', to_char(rule.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
)
FROM organizer_confirmation_rules AS rule
WHERE rule.organizer_id = organizer.id;

ALTER TABLE organizers ADD CONSTRAINT organizers_confirmation_rule_check CHECK (
  confirmation_rule IS NULL OR COALESCE(
    jsonb_typeof(confirmation_rule) = 'object'
    AND pg_input_is_valid(confirmation_rule->>'revision', 'uuid')
    AND pg_input_is_valid(confirmation_rule->>'updatedBy', 'uuid')
    AND jsonb_typeof(confirmation_rule->'updatedAt') = 'string'
    AND (
      (confirmation_rule->'authority' = 'null'::jsonb AND confirmation_rule->'evidencePrompt' = 'null'::jsonb)
      OR (
        confirmation_rule->>'authority' IN ('owner', 'owner_or_admin')
        AND jsonb_typeof(confirmation_rule->'evidencePrompt') = 'string'
        AND length(trim(confirmation_rule->>'evidencePrompt')) BETWEEN 1 AND 500
      )
    ),
    false
  )
);

ALTER TABLE conversations ADD COLUMN inquiry_attention jsonb;
UPDATE conversations
SET inquiry_attention = jsonb_build_object(
  'answeredCustomerMessageId', inquiry_answered_customer_message_id,
  'waitingMessageId', inquiry_waiting_message_id,
  'newCleared', inquiry_new_cleared
)
WHERE inquiry_new_cleared OR inquiry_answered_customer_message_id IS NOT NULL
  OR inquiry_waiting_message_id IS NOT NULL;

ALTER TABLE conversations ADD CONSTRAINT conversations_inquiry_attention_check CHECK (
  inquiry_attention IS NULL OR (
    jsonb_typeof(inquiry_attention) = 'object'
    AND (NOT inquiry_attention ? 'newCleared' OR jsonb_typeof(inquiry_attention->'newCleared') = 'boolean')
    AND COALESCE(jsonb_typeof(inquiry_attention->'answeredCustomerMessageId'), 'null') IN ('null', 'string')
    AND COALESCE(jsonb_typeof(inquiry_attention->'waitingMessageId'), 'null') IN ('null', 'string')
    AND (inquiry_attention->>'answeredCustomerMessageId' IS NULL
      OR pg_input_is_valid(inquiry_attention->>'answeredCustomerMessageId', 'uuid'))
    AND (inquiry_attention->>'waitingMessageId' IS NULL
      OR pg_input_is_valid(inquiry_attention->>'waitingMessageId', 'uuid'))
  )
);

ALTER TABLE inquiry_workflows ADD COLUMN details jsonb NOT NULL DEFAULT '{}';
-- Agreed scope can explicitly clear a submitted value. Preserve nested JSON nulls.
UPDATE inquiry_workflows
SET details =
  CASE WHEN agreed_scope IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('agreedScope', agreed_scope) END
  || CASE WHEN feasibility_checks = '[]'::jsonb THEN '{}'::jsonb ELSE jsonb_build_object('feasibilityChecks', feasibility_checks) END
  || CASE WHEN consultation IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('consultation', consultation) END
  || CASE WHEN quotation_draft IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('quotationDraft', quotation_draft) END;

ALTER TABLE inquiry_workflows ADD CONSTRAINT inquiry_workflows_details_check CHECK (
  jsonb_typeof(details) = 'object'
  AND COALESCE(jsonb_typeof(details->'agreedScope'), 'null') IN ('null', 'object')
  AND COALESCE(jsonb_typeof(details->'feasibilityChecks'), 'array') = 'array'
  AND COALESCE(jsonb_typeof(details->'consultation'), 'null') IN ('null', 'object')
  AND (COALESCE(jsonb_typeof(details->'quotationDraft'), 'null') = 'null' OR (
    jsonb_typeof(details->'quotationDraft') = 'object'
    AND COALESCE(pg_input_is_valid(details #>> '{quotationDraft,revision}', 'uuid'), false)
  ))
);

ALTER TABLE audit_events ADD COLUMN inquiry_workflow_booking_id uuid;
ALTER TABLE audit_events
  ADD CONSTRAINT audit_events_inquiry_workflow_fkey
    FOREIGN KEY (organizer_id, inquiry_workflow_booking_id)
    REFERENCES inquiry_workflows (organizer_id, booking_request_id) ON DELETE CASCADE,
  ADD CONSTRAINT audit_events_inquiry_workflow_check CHECK (
    (inquiry_workflow_booking_id IS NULL AND action <> 'inquiry.workflow_changed') OR (
      inquiry_workflow_booking_id IS NOT NULL
      AND action = 'inquiry.workflow_changed' AND entity_type = 'booking_request'
      AND entity_id = inquiry_workflow_booking_id
      AND COALESCE(
        jsonb_typeof(metadata) = 'object'
        AND pg_input_is_valid(metadata->>'requestId', 'uuid')
        AND jsonb_typeof(metadata->'revision') = 'number'
        AND CASE WHEN pg_input_is_valid(metadata->>'revision', 'integer')
          THEN (metadata->>'revision')::integer > 0 ELSE false END
        AND jsonb_typeof(metadata->'request') = 'object'
        AND jsonb_typeof(metadata->'summary') = 'string'
        AND jsonb_typeof(metadata->'note') IN ('null', 'string')
        AND jsonb_typeof(metadata->'scope') = 'array',
        false
      )
    )
  );

INSERT INTO audit_events (
  id, organizer_id, actor_id, action, entity_type, entity_id, inquiry_workflow_booking_id, metadata, created_at
)
SELECT id, organizer_id, actor_id, 'inquiry.workflow_changed', 'booking_request',
  booking_request_id, booking_request_id, jsonb_build_object(
    'requestId', request_id, 'revision', revision, 'request', request,
    'summary', summary, 'note', note, 'scope', scope
  ), created_at
FROM inquiry_workflow_history;

CREATE UNIQUE INDEX audit_events_inquiry_workflow_revision_key ON audit_events
  (organizer_id, inquiry_workflow_booking_id, ((metadata->>'revision')::integer))
  WHERE inquiry_workflow_booking_id IS NOT NULL;
CREATE UNIQUE INDEX audit_events_inquiry_workflow_request_key ON audit_events
  (organizer_id, inquiry_workflow_booking_id, ((metadata->>'requestId')::uuid))
  WHERE inquiry_workflow_booking_id IS NOT NULL;

DROP TABLE inquiry_workflow_history;
DROP TABLE organizer_confirmation_rules;

ALTER TABLE conversations
  DROP COLUMN inquiry_answered_customer_message_id,
  DROP COLUMN inquiry_waiting_message_id,
  DROP COLUMN inquiry_new_cleared;

ALTER TABLE inquiry_workflows
  DROP COLUMN agreed_scope,
  DROP COLUMN feasibility_checks,
  DROP COLUMN consultation,
  DROP COLUMN quotation_draft,
  DROP COLUMN quotation_draft_revision,
  DROP COLUMN confirmed_at;

CREATE INDEX inquiry_workflows_due_idx ON inquiry_workflows (organizer_id, follow_up_due_on)
  WHERE follow_up_due_on IS NOT NULL AND closed_at IS NULL;

COMMIT;
