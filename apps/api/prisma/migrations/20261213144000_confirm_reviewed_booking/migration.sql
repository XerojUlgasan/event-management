-- Keep stored rules and evidence for historical confirmations.
ALTER TABLE inquiry_event_briefs
  ALTER COLUMN evidence DROP NOT NULL,
  ALTER COLUMN rule_snapshot DROP NOT NULL,
  ADD COLUMN budget_revision text,
  ADD CONSTRAINT inquiry_event_briefs_confirmation_check CHECK (
    (budget_revision IS NULL AND evidence IS NOT NULL AND rule_snapshot IS NOT NULL)
    OR (budget_revision IS NOT NULL AND budget_revision ~ '^[0-9a-f]{64}$'
      AND evidence IS NULL AND rule_snapshot IS NULL)
  );
