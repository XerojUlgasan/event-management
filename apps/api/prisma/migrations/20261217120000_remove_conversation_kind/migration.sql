ALTER TABLE conversations
  ALTER COLUMN organizer_id DROP DEFAULT,
  DROP CONSTRAINT conversations_kind_scope_check,
  ADD CONSTRAINT conversations_organizer_scope_check CHECK (
    organizer_id IS NOT NULL
    OR (customer_id IS NOT NULL AND guest_identity_id IS NULL
      AND claimed_guest_identity_id IS NULL AND booking_request_id IS NULL)
  );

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
          (conversation.customer_id = viewer.id AND conversation.guest_identity_id IS NULL)
          OR (
            NOT coalesce(conversation.ai_handoff @> '{"visibility":"customer_only"}'::jsonb, false)
            AND (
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

ALTER TABLE conversations DROP COLUMN kind;
DROP TYPE conversation_kind;
