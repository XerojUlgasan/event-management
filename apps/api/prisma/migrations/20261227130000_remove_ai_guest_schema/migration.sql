BEGIN;
SELECT pg_advisory_xact_lock(1129073994, 1);
DELETE FROM public.background_jobs WHERE type IN (
  'process_message', 'process_image_message', 'embed_package', 'embed_service',
  'extract_supporting_document', 'embed_document_chunk'
);
DELETE FROM public.background_jobs
WHERE type = 'send_notification_email'
  AND (
    payload->>'notificationId' IN (SELECT id::text FROM public.notifications WHERE type = 'human_review_requested')
    OR dedupe_key IN (SELECT id::text FROM public.notifications WHERE type = 'human_review_requested')
  );
DELETE FROM public.notifications WHERE type = 'human_review_requested';
ALTER TYPE public.notification_type RENAME TO notification_type_old;
CREATE TYPE public.notification_type AS ENUM ('booking_request_created','booking_status_updated','quotation_sent','day_change_decided','event_day_updated','consultation_updated','day_change_declined','day_change_requested','booking_cancelled_by_customer','quotation_responded','event_day_declined','booking_confirmed');
ALTER TABLE public.notifications ALTER COLUMN type TYPE public.notification_type USING type::text::public.notification_type;
DROP TYPE public.notification_type_old;
DROP TABLE public.ai_tool_calls, public.guest_message_requests, public.supporting_document_chunks, public.supporting_documents, public.catalog_knowledge, public.ai_agent_settings;
DELETE FROM public.conversations WHERE customer_id IS NULL OR ai_handoff @> '{"visibility":"customer_only"}'::jsonb;
DELETE FROM public.messages WHERE sender_role = 'assistant' OR (sender_role = 'customer' AND sender_id IS NULL);
DROP TRIGGER messages_validate_reply ON public.messages;
ALTER TABLE public.messages DROP CONSTRAINT messages_sender_role_matches_id_check,
  DROP CONSTRAINT messages_assistant_catalog_browse_check,
  DROP CONSTRAINT messages_assistant_catalog_recommendations_check,
  DROP CONSTRAINT messages_assistant_suggested_replies_check,
  DROP CONSTRAINT messages_inquiry_reply_role_check,
  DROP CONSTRAINT messages_milestone_actor;
ALTER TABLE public.messages DROP COLUMN guest_origin,
  DROP COLUMN catalog_browse,
  DROP COLUMN catalog_recommendations,
  DROP COLUMN suggested_replies,
  DROP COLUMN reply_to_message_id;
ALTER TABLE public.messages ALTER COLUMN sender_role DROP DEFAULT;
ALTER TYPE public.message_sender_role RENAME TO message_sender_role_old;
CREATE TYPE public.message_sender_role AS ENUM ('customer','admin');
ALTER TABLE public.messages ALTER COLUMN sender_role TYPE public.message_sender_role USING sender_role::text::public.message_sender_role;
ALTER TABLE public.messages ALTER COLUMN sender_role SET DEFAULT 'customer',
  ADD CONSTRAINT messages_sender_role_matches_id_check CHECK (sender_id IS NOT NULL);
DROP TYPE public.message_sender_role_old;
ALTER TABLE public.messages ADD CONSTRAINT messages_inquiry_reply_role_check CHECK ((inquiry_reply IS NULL AND shared_catalog IS NULL) OR (sender_role = 'admin' AND quotation_id IS NULL AND inquiry_milestone IS NULL)),
  ADD CONSTRAINT messages_milestone_actor CHECK (inquiry_milestone IS NULL OR (sender_role = 'admin' AND quotation_id IS NULL));
ALTER TABLE public.message_images DROP COLUMN interpretation;
ALTER TABLE public.conversations DROP CONSTRAINT conversations_owner_check,
  DROP CONSTRAINT conversations_organizer_scope_check;
ALTER TABLE public.conversations DROP COLUMN ai_enabled,
  DROP COLUMN ai_version,
  DROP COLUMN ai_handoff,
  DROP COLUMN conversation_memory,
  DROP COLUMN guest_identity_id,
  DROP COLUMN claimed_guest_identity_id,
  DROP COLUMN guest_customer_message_count;
ALTER TABLE public.conversations ADD CONSTRAINT conversations_owner_check CHECK (customer_id IS NOT NULL),
  ADD CONSTRAINT conversations_organizer_scope_check CHECK (organizer_id IS NOT NULL OR (customer_id IS NOT NULL AND booking_request_id IS NULL));
DROP TABLE public.guest_chat_identities;
DROP TYPE public.ai_tool_call_status, public.ai_agent_personality, public.document_extraction_status;
DROP FUNCTION IF EXISTS public.validate_ai_tool_call_messages();
DROP FUNCTION IF EXISTS public.validate_message_reply();
DROP EXTENSION IF EXISTS vector;
-- Plain PostgreSQL environments do not install the Supabase Realtime policy.
DO $migration$
BEGIN
  IF to_regprocedure('clemora_realtime_access.can_receive_conversation(text)') IS NULL THEN
    RETURN;
  END IF;

  CREATE OR REPLACE FUNCTION clemora_realtime_access.can_receive_conversation(requested_topic text)
  RETURNS boolean
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path = ''
  AS $function$
  DECLARE
    claims jsonb := nullif(pg_catalog.current_setting('request.jwt.claims', true), '')::jsonb;
    conversation_claim text := claims ->> 'conversation_id';
    session_claim text := claims ->> 'clemora_session_id';
    subject_claim text := claims ->> 'sub';
    uuid_pattern constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  BEGIN
    IF claims ->> 'clemora_scope' IS DISTINCT FROM 'conversation_messages'
      OR claims ->> 'role' IS DISTINCT FROM 'authenticated'
      OR requested_topic IS DISTINCT FROM 'conversation:' || conversation_claim
      OR coalesce(conversation_claim, '') !~ uuid_pattern
      OR coalesce(session_claim, '') !~ uuid_pattern
      OR coalesce(subject_claim, '') !~ uuid_pattern THEN
      RETURN false;
    END IF;

    RETURN EXISTS (
      SELECT 1
      FROM public.sessions AS session
      JOIN public.users AS viewer ON viewer.id = session.user_id
      JOIN public.conversations AS conversation ON conversation.id = conversation_claim::uuid
      WHERE session.id = session_claim::uuid
        AND session.user_id = subject_claim::uuid
        AND session.expires_at > now()
        AND viewer.role <> 'super_admin'
        AND (
          (conversation.customer_id = viewer.id)
          OR (
            (
              EXISTS (
                SELECT 1 FROM public.booking_requests AS booking
                WHERE booking.id = conversation.booking_request_id
                  AND booking.organizer_id = conversation.organizer_id
                  AND booking.customer_id = conversation.customer_id
                  AND booking.submitted_at IS NOT NULL
              )
              OR EXISTS (
                SELECT 1 FROM public.messages AS message
                WHERE message.conversation_id = conversation.id
                  AND message.sender_role IN ('customer', 'admin')
              )
            )
            AND EXISTS (
              SELECT 1 FROM public.organizer_memberships AS member
              WHERE member.organizer_id = conversation.organizer_id
                AND member.user_id = viewer.id
                AND (member.role = 'admin' OR (member.role = 'owner' AND member.activated_at IS NOT NULL))
            )
          )
        )
    );
  END;
  $function$;
END;
$migration$;

COMMIT;
