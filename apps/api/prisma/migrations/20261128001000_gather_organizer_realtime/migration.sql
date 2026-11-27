BEGIN;

SET LOCAL lock_timeout = '5s';

DO $migration$
BEGIN
  -- Plain PostgreSQL deployments use HTTP polling.
  IF to_regclass('realtime.messages') IS NULL THEN
    RETURN;
  END IF;

  -- The existing policies cover both formats through their topic prefixes.
  -- A token without organizer_id can join only the legacy namespace.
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
    organizer_claim text := claims ->> 'organizer_id';
    session_claim text := claims ->> 'clemora_session_id';
    subject_claim text := claims ->> 'sub';
    uuid_pattern constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  BEGIN
    IF claims ->> 'clemora_scope' IS DISTINCT FROM 'conversation_messages'
      OR claims ->> 'role' IS DISTINCT FROM 'authenticated'
      OR requested_topic IS DISTINCT FROM concat_ws(':', 'conversation', organizer_claim, conversation_claim)
      OR coalesce(conversation_claim, '') !~ uuid_pattern
      OR (organizer_claim IS NOT NULL AND organizer_claim !~ uuid_pattern)
      OR coalesce(session_claim, '') !~ uuid_pattern
      OR coalesce(subject_claim, '') !~ uuid_pattern THEN
      RETURN false;
    END IF;

    RETURN EXISTS (
      SELECT 1
      FROM public.sessions AS session
      JOIN public.users AS viewer ON viewer.id = session.user_id
      JOIN public.conversations AS conversation ON conversation.id = conversation_claim::uuid
      LEFT JOIN public.organizer_memberships AS membership
        ON membership.organizer_id = conversation.organizer_id AND membership.user_id = viewer.id
      WHERE session.id = session_claim::uuid
        AND session.user_id = subject_claim::uuid
        AND session.expires_at > now()
        AND conversation.organizer_id IS NOT DISTINCT FROM organizer_claim::uuid
        AND conversation.customer_id IS NOT NULL
        AND conversation.guest_identity_id IS NULL
        AND CASE WHEN organizer_claim IS NULL
          THEN viewer.role = 'admin' OR (viewer.role = 'customer' AND conversation.customer_id = viewer.id)
          ELSE membership.role = 'admin' OR (membership.role = 'customer' AND conversation.customer_id = viewer.id)
        END
    );
  END;
  $function$;

  CREATE OR REPLACE FUNCTION clemora_realtime_access.can_receive_notifications(requested_topic text)
  RETURNS boolean
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path = ''
  AS $function$
  DECLARE
    claims jsonb := nullif(pg_catalog.current_setting('request.jwt.claims', true), '')::jsonb;
    organizer_claim text := claims ->> 'organizer_id';
    session_claim text := claims ->> 'clemora_session_id';
    subject_claim text := claims ->> 'sub';
    uuid_pattern constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  BEGIN
    IF claims ->> 'clemora_scope' IS DISTINCT FROM 'user_notifications'
      OR claims ->> 'role' IS DISTINCT FROM 'authenticated'
      OR requested_topic IS DISTINCT FROM concat_ws(':', 'notifications', organizer_claim, subject_claim)
      OR (organizer_claim IS NOT NULL AND organizer_claim !~ uuid_pattern)
      OR coalesce(session_claim, '') !~ uuid_pattern
      OR coalesce(subject_claim, '') !~ uuid_pattern THEN
      RETURN false;
    END IF;

    RETURN EXISTS (
      SELECT 1
      FROM public.sessions AS session
      WHERE session.id = session_claim::uuid
        AND session.user_id = subject_claim::uuid
        AND session.expires_at > now()
        AND (organizer_claim IS NULL OR EXISTS (
          SELECT 1 FROM public.organizer_memberships AS membership
          WHERE membership.organizer_id = organizer_claim::uuid AND membership.user_id = session.user_id
        ))
    );
  END;
  $function$;

  CREATE OR REPLACE FUNCTION clemora_conversation_events.broadcast_message_added(
    conversation_id uuid,
    event_payload jsonb
  )
  RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
  AS $function$
  DECLARE
    organizer uuid;
  BEGIN
    SELECT conversation.organizer_id INTO organizer
    FROM public.conversations AS conversation
    JOIN public.messages AS message ON message.conversation_id = conversation.id
      AND message.id::text = event_payload -> 'message' ->> 'id'
    WHERE conversation.id = $1
      AND conversation.organizer_id IS NOT DISTINCT FROM gather_organizer_access.current_organizer_id()
      AND conversation.customer_id IS NOT NULL
      AND conversation.guest_identity_id IS NULL
      AND event_payload ->> 'conversationId' = $1::text;

    IF NOT FOUND THEN
      RETURN;
    END IF;

    PERFORM realtime.send(
      event_payload,
      'conversation_message_added',
      concat_ws(':', 'conversation', organizer::text, conversation_id::text),
      true
    );
  EXCEPTION WHEN OTHERS THEN
    -- Keep the saved message available through HTTP when broadcast fails.
    RAISE WARNING 'Unable to broadcast conversation message (%).', SQLSTATE;
  END;
  $function$;

  GRANT USAGE ON SCHEMA clemora_conversation_events TO gather_tenant_runtime;
  GRANT EXECUTE ON FUNCTION clemora_conversation_events.broadcast_message_added(uuid, jsonb)
    TO gather_tenant_runtime;

  CREATE OR REPLACE FUNCTION clemora_realtime_access.broadcast_notification_change()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = ''
  AS $function$
  BEGIN
    PERFORM realtime.send(
      '{"type":"notifications_changed"}'::jsonb,
      'notifications_changed',
      concat_ws(':', 'notifications', NEW.organizer_id::text, NEW.recipient_user_id::text),
      true
    );

    RETURN NULL;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'Unable to broadcast notification change (%).', SQLSTATE;
    RETURN NULL;
  END;
  $function$;
END;
$migration$;

COMMIT;
