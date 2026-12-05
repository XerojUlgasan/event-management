BEGIN;

-- Block checkout writes on the old representation until the backfill is complete.
LOCK TABLE organizer_onboardings IN ACCESS EXCLUSIVE MODE;

ALTER TABLE organizers ADD COLUMN business_named_at TIMESTAMPTZ(6);
ALTER TABLE organizer_memberships
  ADD COLUMN activated_at TIMESTAMPTZ(6),
  DROP CONSTRAINT organizer_memberships_role_check,
  ADD CONSTRAINT organizer_memberships_role_check CHECK (role IN ('owner', 'admin', 'customer')),
  ADD CONSTRAINT organizer_memberships_owner_activation_check
    CHECK (role = 'owner' OR activated_at IS NULL);

UPDATE organizers AS organizer
SET business_named_at = onboarding.business_named_at
FROM organizer_onboardings AS onboarding
WHERE organizer.id = onboarding.organizer_id
  AND onboarding.business_named_at IS NOT NULL;

-- Preserve the grant time of paid buyers with an existing admin membership.
-- Unpaid or revoked buyers retain a checkout reference without gaining access.
INSERT INTO organizer_memberships (organizer_id, user_id, role, activated_at)
SELECT onboarding.organizer_id, onboarding.user_id, 'owner',
  CASE WHEN subscription.plan_code IS NOT NULL AND membership.role = 'admin'
    THEN membership.created_at
  END
FROM organizer_onboardings AS onboarding
LEFT JOIN organizer_subscriptions AS subscription
  ON subscription.organizer_id = onboarding.organizer_id
LEFT JOIN organizer_memberships AS membership
  ON membership.organizer_id = onboarding.organizer_id
  AND membership.user_id = onboarding.user_id
ON CONFLICT (organizer_id, user_id)
DO UPDATE SET role = EXCLUDED.role, activated_at = EXCLUDED.activated_at;

CREATE UNIQUE INDEX organizer_memberships_one_owner_per_organizer_idx
  ON organizer_memberships (organizer_id) WHERE role = 'owner';

CREATE UNIQUE INDEX organizer_memberships_one_pending_owner_per_user_idx
  ON organizer_memberships (user_id) WHERE role = 'owner' AND activated_at IS NULL;

DROP TABLE organizer_onboardings;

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
        AND viewer.role <> 'super_admin'
        AND (
          conversation.customer_id = viewer.id
          OR EXISTS (
            SELECT 1 FROM public.organizer_memberships AS member
            WHERE member.organizer_id = conversation.organizer_id
              AND member.user_id = viewer.id
              AND (member.role = 'admin' OR (member.role = 'owner' AND member.activated_at IS NOT NULL))
          )
        )
    );
  END;
  $function$;
END;
$migration$;

COMMIT;
