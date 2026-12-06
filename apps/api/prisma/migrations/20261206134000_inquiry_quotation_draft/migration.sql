ALTER TABLE inquiry_workflows
  ADD COLUMN quotation_draft jsonb,
  ADD COLUMN quotation_draft_revision uuid,
  ADD CONSTRAINT inquiry_workflows_draft_revision CHECK
    ((quotation_draft IS NULL) = (quotation_draft_revision IS NULL));
