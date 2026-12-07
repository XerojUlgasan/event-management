ALTER TABLE conversations
  ADD COLUMN inquiry_answered_customer_message_id uuid,
  ADD COLUMN inquiry_waiting_message_id uuid,
  ADD COLUMN inquiry_new_cleared boolean NOT NULL DEFAULT false;

ALTER TABLE messages
  ADD COLUMN inquiry_reply jsonb,
  ADD COLUMN shared_catalog jsonb,
  ADD CONSTRAINT messages_inquiry_reply_role_check CHECK (
    (inquiry_reply IS NULL AND shared_catalog IS NULL)
    OR (sender_role = 'admin' AND quotation_id IS NULL AND inquiry_milestone IS NULL)
  );

ALTER TABLE message_images
  ADD COLUMN validated_inquiry_photo boolean NOT NULL DEFAULT false;

-- Older staff replies could only answer messages already in the thread.
-- Seed the last such acknowledgement without treating quotes as human replies.
WITH historical_replies AS (
  SELECT DISTINCT ON (c.id)
    c.id AS conversation_id,
    staff.id,
    staff.created_at
  FROM conversations c
  JOIN booking_requests b ON b.id = c.booking_request_id
    AND b.organizer_id = c.organizer_id AND b.customer_id = c.customer_id
  JOIN messages staff ON staff.conversation_id = c.id
  WHERE b.submitted_at IS NOT NULL AND staff.created_at >= b.submitted_at
    AND staff.sender_role = 'admin' AND staff.sender_id IS NOT NULL
    AND staff.quotation_id IS NULL AND staff.inquiry_milestone IS NULL
  ORDER BY c.id, staff.created_at DESC, staff.id DESC
)
UPDATE conversations c
SET inquiry_new_cleared = true,
    inquiry_answered_customer_message_id = (
      SELECT m.id FROM messages m
      WHERE m.conversation_id = c.id AND m.sender_role = 'customer'
        AND m.sender_id = c.customer_id AND NOT m.guest_origin
        AND (m.created_at, m.id) < (staff.created_at, staff.id)
      ORDER BY m.created_at DESC, m.id DESC LIMIT 1
    )
FROM historical_replies staff
WHERE c.id = staff.conversation_id;
