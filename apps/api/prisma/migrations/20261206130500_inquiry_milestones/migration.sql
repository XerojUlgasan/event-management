ALTER TABLE messages ADD COLUMN inquiry_milestone text;
ALTER TABLE messages ADD CONSTRAINT messages_milestone_actor
  CHECK (inquiry_milestone IS NULL OR (sender_role = 'admin' AND quotation_id IS NULL));
