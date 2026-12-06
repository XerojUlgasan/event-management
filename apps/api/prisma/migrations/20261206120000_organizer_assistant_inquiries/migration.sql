ALTER TABLE public.conversations
  ADD COLUMN is_organizer_assistant boolean NOT NULL DEFAULT false;

ALTER TABLE public.booking_requests
  ADD COLUMN assistant_draft_details jsonb,
  ADD CONSTRAINT booking_requests_assistant_draft_details_check CHECK (
    assistant_draft_details IS NULL
    OR (submitted_at IS NULL AND jsonb_typeof(assistant_draft_details) = 'object')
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
        AND conversation.customer_id IS NOT NULL
        AND conversation.guest_identity_id IS NULL
        AND (
          (viewer.role <> 'super_admin' AND conversation.customer_id = viewer.id)
          OR (viewer.role <> 'super_admin' AND NOT conversation.is_organizer_assistant AND EXISTS (
              SELECT 1 FROM public.organizer_memberships AS member
              WHERE member.organizer_id = conversation.organizer_id
                AND member.user_id = viewer.id
                AND member.role = 'admin'
            ))
        )
    );
  END;
  $function$;
END;
$migration$;
