BEGIN;

SET LOCAL lock_timeout = '5s';

-- The API uses this role only after selecting the request's organizer. Keep
-- the migration/worker connection privileged for maintenance and queue claims.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'gather_tenant_runtime') THEN
    BEGIN
      CREATE ROLE gather_tenant_runtime NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
    EXCEPTION WHEN duplicate_object OR unique_violation THEN
      -- Roles are cluster-wide. Fresh databases may replay in parallel.
      NULL;
    END;
  END IF;

  IF EXISTS (
    SELECT FROM pg_roles WHERE rolname = 'gather_tenant_runtime'
      AND (rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)
  ) THEN
    RAISE EXCEPTION 'gather_tenant_runtime must be a non-privileged group role';
  END IF;

  EXECUTE format('GRANT gather_tenant_runtime TO %I', current_user);
END;
$$;

GRANT USAGE ON SCHEMA public TO gather_tenant_runtime;

-- Hosted Supabase may install pgvector outside public.
DO $$
DECLARE
  vector_schema text;
BEGIN
  SELECT namespace.nspname INTO vector_schema
  FROM pg_extension AS extension
  JOIN pg_namespace AS namespace ON namespace.oid = extension.extnamespace
  WHERE extension.extname = 'vector';

  EXECUTE format('GRANT USAGE ON SCHEMA %I TO gather_tenant_runtime', vector_schema);
END;
$$;

GRANT EXECUTE ON FUNCTION public.clemora_quotation_items_valid(jsonb),
  public.clemora_quotation_total(integer, jsonb) TO gather_tenant_runtime;

CREATE SCHEMA gather_organizer_access;
REVOKE ALL ON SCHEMA gather_organizer_access FROM PUBLIC;
GRANT USAGE ON SCHEMA gather_organizer_access TO gather_tenant_runtime;

CREATE FUNCTION gather_organizer_access.current_organizer_id()
RETURNS uuid
LANGUAGE sql STABLE
SET search_path = ''
AS $$
  SELECT nullif(pg_catalog.current_setting('gather.organizer_id', true), '')::uuid
$$;

REVOKE ALL ON FUNCTION gather_organizer_access.current_organizer_id() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION gather_organizer_access.current_organizer_id() TO gather_tenant_runtime;

CREATE TABLE public.organizers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name text NOT NULL CHECK (btrim(name) <> '')
);

CREATE TABLE public.organizer_memberships (
  organizer_id uuid NOT NULL REFERENCES public.organizers(id) ON DELETE RESTRICT ON UPDATE NO ACTION,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE ON UPDATE NO ACTION,
  role text NOT NULL CHECK (role IN ('admin', 'customer')),
  PRIMARY KEY (organizer_id, user_id)
);

CREATE INDEX organizer_memberships_user_id_idx ON public.organizer_memberships(user_id);

-- Add the nullable column first. Setting the default afterward leaves each
-- existing row in the legacy namespace, even if a deployment session has a GUC.
DO $$
DECLARE
  target_table text;
BEGIN
  FOREACH target_table IN ARRAY ARRAY[
    'packages', 'services', 'media_assets', 'showcase_records', 'booking_requests',
    'conversations', 'guest_chat_identities', 'supporting_documents',
    'business_information', 'ai_agent_settings', 'notifications', 'audit_events', 'background_jobs'
  ] LOOP
    EXECUTE format(
      'ALTER TABLE public.%I ADD COLUMN organizer_id uuid
        REFERENCES public.organizers(id) ON DELETE RESTRICT ON UPDATE NO ACTION',
      target_table
    );
    EXECUTE format(
      'ALTER TABLE public.%I ALTER COLUMN organizer_id
        SET DEFAULT gather_organizer_access.current_organizer_id()',
      target_table
    );
  END LOOP;
END;
$$;

DROP INDEX public.packages_slug_key;
CREATE UNIQUE INDEX packages_organizer_id_slug_key
  ON public.packages(organizer_id, slug) NULLS NOT DISTINCT;
DROP INDEX public.services_slug_key;
CREATE UNIQUE INDEX services_organizer_id_slug_key
  ON public.services(organizer_id, slug) NULLS NOT DISTINCT;
ALTER TABLE public.showcase_records DROP CONSTRAINT showcase_records_slug_key;
CREATE UNIQUE INDEX showcase_records_organizer_id_slug_key
  ON public.showcase_records(organizer_id, slug) NULLS NOT DISTINCT;

DROP INDEX public.guest_chat_identities_token_hash_key;
CREATE UNIQUE INDEX guest_chat_identities_organizer_id_token_hash_key
  ON public.guest_chat_identities(organizer_id, token_hash) NULLS NOT DISTINCT;

ALTER TABLE public.business_information
  ADD COLUMN row_id uuid NOT NULL DEFAULT gen_random_uuid(),
  DROP CONSTRAINT business_information_pkey,
  ADD PRIMARY KEY (row_id);
CREATE UNIQUE INDEX business_information_organizer_id_id_key
  ON public.business_information(organizer_id, id) NULLS NOT DISTINCT;

ALTER TABLE public.ai_agent_settings
  ADD COLUMN row_id uuid NOT NULL DEFAULT gen_random_uuid(),
  DROP CONSTRAINT ai_agent_settings_pkey,
  ADD PRIMARY KEY (row_id);
CREATE UNIQUE INDEX ai_agent_settings_organizer_id_id_key
  ON public.ai_agent_settings(organizer_id, id) NULLS NOT DISTINCT;

ALTER TABLE public.notifications DROP CONSTRAINT notifications_recipient_source_event_key;
CREATE UNIQUE INDEX notifications_recipient_source_event_key
  ON public.notifications(organizer_id, recipient_user_id, type, source_event_id) NULLS NOT DISTINCT;

DROP INDEX public.background_jobs_pending_type_dedupe_key_key;
CREATE UNIQUE INDEX background_jobs_pending_type_dedupe_key_key
  ON public.background_jobs(organizer_id, type, dedupe_key) NULLS NOT DISTINCT
  WHERE status = 'pending' AND dedupe_key IS NOT NULL;

CREATE INDEX media_assets_organizer_id_idx ON public.media_assets(organizer_id);
CREATE INDEX booking_requests_organizer_id_idx ON public.booking_requests(organizer_id);
CREATE INDEX conversations_organizer_id_idx ON public.conversations(organizer_id);
CREATE INDEX supporting_documents_organizer_id_idx ON public.supporting_documents(organizer_id);
CREATE INDEX audit_events_organizer_id_idx ON public.audit_events(organizer_id);
CREATE INDEX background_jobs_organizer_id_idx ON public.background_jobs(organizer_id);

-- Global identity is resolved before switching roles. Tenant operations can
-- join the basic identity columns and verify session liveness for Realtime.
GRANT SELECT(id, email, display_name, role, created_at, updated_at)
  ON public.users TO gather_tenant_runtime;
CREATE POLICY gather_identity_lookup ON public.users FOR SELECT TO gather_tenant_runtime USING (true);
GRANT SELECT(id, user_id, expires_at) ON public.sessions TO gather_tenant_runtime;
CREATE POLICY gather_session_lookup ON public.sessions FOR SELECT TO gather_tenant_runtime USING (true);

ALTER TABLE public.organizers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organizer_memberships ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.organizers, public.organizer_memberships FROM PUBLIC;

DO $$
DECLARE
  client_role text;
BEGIN
  FOR client_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated') LOOP
    EXECUTE format('REVOKE ALL ON public.organizers, public.organizer_memberships FROM %I', client_role);
  END LOOP;
END;
$$;

GRANT SELECT ON public.organizers, public.organizer_memberships TO gather_tenant_runtime;
CREATE POLICY gather_organizer_lookup ON public.organizers
  FOR SELECT TO gather_tenant_runtime
  USING (id = (SELECT gather_organizer_access.current_organizer_id()));
CREATE POLICY gather_membership_lookup ON public.organizer_memberships
  FOR SELECT TO gather_tenant_runtime
  USING (organizer_id = (SELECT gather_organizer_access.current_organizer_id()));

-- The base policies scope reads and writes. Separate restrictive checks below
-- validate additional references on writes without making visibility recursive.
DO $$
DECLARE
  target_table text;
  scope constant text := '(organizer_id = (SELECT gather_organizer_access.current_organizer_id())
    OR (organizer_id IS NULL AND (SELECT gather_organizer_access.current_organizer_id()) IS NULL))';
BEGIN
  FOREACH target_table IN ARRAY ARRAY[
    'packages', 'services', 'media_assets', 'showcase_records', 'booking_requests',
    'conversations', 'guest_chat_identities', 'supporting_documents',
    'business_information', 'ai_agent_settings', 'notifications', 'audit_events', 'background_jobs'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', target_table);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO gather_tenant_runtime', target_table);
    EXECUTE format(
      'CREATE POLICY gather_organizer_scope ON public.%I TO gather_tenant_runtime
        USING (%s) WITH CHECK (%s)',
      target_table, scope, scope
    );
  END LOOP;
END;
$$;

REVOKE UPDATE, DELETE ON public.audit_events, public.notifications FROM gather_tenant_runtime;
GRANT UPDATE (read_at) ON public.notifications TO gather_tenant_runtime;

-- Existing foreign keys use globally unique IDs. Verify referenced records
-- through the scoped SELECT policy before accepting those links.
CREATE POLICY gather_package_links ON public.packages AS RESTRICTIVE FOR ALL TO gather_tenant_runtime
  USING (true)
  WITH CHECK (
    (thumbnail_media_id IS NULL OR EXISTS (SELECT FROM public.media_assets AS asset WHERE asset.id = packages.thumbnail_media_id))
    AND (custom_for_booking_request_id IS NULL OR EXISTS (
      SELECT FROM public.booking_requests AS booking WHERE booking.id = packages.custom_for_booking_request_id
    ))
  );

CREATE POLICY gather_service_links ON public.services AS RESTRICTIVE FOR ALL TO gather_tenant_runtime
  USING (true)
  WITH CHECK (
    thumbnail_media_id IS NULL OR EXISTS (SELECT FROM public.media_assets AS asset WHERE asset.id = services.thumbnail_media_id)
  );

CREATE POLICY gather_showcase_links ON public.showcase_records AS RESTRICTIVE FOR ALL TO gather_tenant_runtime
  USING (true)
  WITH CHECK (
    EXISTS (SELECT FROM public.media_assets AS asset WHERE asset.id = showcase_records.cover_media_id)
  );

CREATE POLICY gather_media_links ON public.media_assets AS RESTRICTIVE FOR ALL TO gather_tenant_runtime
  USING (true)
  WITH CHECK (
    showcase_record_id IS NULL OR EXISTS (SELECT FROM public.showcase_records AS showcase WHERE showcase.id = media_assets.showcase_record_id)
  );

CREATE POLICY gather_booking_links ON public.booking_requests AS RESTRICTIVE FOR ALL TO gather_tenant_runtime
  USING (true)
  WITH CHECK (
    package_id IS NULL OR EXISTS (SELECT FROM public.packages AS package WHERE package.id = booking_requests.package_id)
  );

CREATE POLICY gather_conversation_links ON public.conversations AS RESTRICTIVE FOR ALL TO gather_tenant_runtime
  USING (true)
  WITH CHECK (
    (booking_request_id IS NULL OR EXISTS (SELECT FROM public.booking_requests AS booking WHERE booking.id = conversations.booking_request_id))
    AND (guest_identity_id IS NULL OR EXISTS (SELECT FROM public.guest_chat_identities AS guest WHERE guest.id = conversations.guest_identity_id))
    AND (claimed_guest_identity_id IS NULL OR EXISTS (
      SELECT FROM public.guest_chat_identities AS guest WHERE guest.id = conversations.claimed_guest_identity_id
    ))
  );

-- Child rows stay owned by their parent. This also scopes inserts and raw SQL
-- without copying the organizer onto every message, quotation, or chunk.
DO $$
DECLARE
  child record;
BEGIN
  FOR child IN
    SELECT * FROM (VALUES
      ('messages', 'EXISTS (SELECT FROM public.conversations AS root WHERE root.id = messages.conversation_id)'),
      ('message_images', 'EXISTS (SELECT FROM public.messages AS parent WHERE parent.id = message_images.message_id)'),
      ('guest_message_requests', 'EXISTS (SELECT FROM public.conversations AS root WHERE root.id = guest_message_requests.conversation_id)'),
      ('ai_tool_calls', 'EXISTS (SELECT FROM public.messages AS parent
        WHERE parent.id = COALESCE(ai_tool_calls.source_message_id, ai_tool_calls.customer_message_id))'),
      ('quotations', 'EXISTS (SELECT FROM public.booking_requests AS root WHERE root.id = quotations.booking_request_id)'),
      ('booking_request_status_history', 'EXISTS (SELECT FROM public.booking_requests AS root WHERE root.id = booking_request_status_history.booking_request_id)'),
      ('events_day', 'EXISTS (SELECT FROM public.booking_requests AS root WHERE root.id = events_day.booking_request_id)'),
      ('catalog_knowledge', 'EXISTS (SELECT FROM public.packages AS root WHERE root.id = catalog_knowledge.package_id)
        OR EXISTS (SELECT FROM public.services AS root WHERE root.id = catalog_knowledge.service_id)'),
      ('supporting_document_chunks', 'EXISTS (SELECT FROM public.supporting_documents AS root WHERE root.id = supporting_document_chunks.document_id)')
    ) AS children(table_name, scope)
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', child.table_name);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO gather_tenant_runtime', child.table_name);
    EXECUTE format(
      'CREATE POLICY gather_parent_scope ON public.%I TO gather_tenant_runtime
       USING (%s) WITH CHECK (%s)',
      child.table_name, child.scope, child.scope
    );
  END LOOP;
END;
$$;

-- Quotation revision/message links, message replies, and AI tool call message
-- links already have triggers that read the referenced rows as the caller.
CREATE POLICY gather_quotation_package ON public.quotations AS RESTRICTIVE FOR INSERT TO gather_tenant_runtime
  WITH CHECK (
    EXISTS (SELECT FROM public.packages AS package WHERE package.id = quotations.offered_package_id)
  );

-- The guest replay table stores message identifiers without foreign keys.
CREATE POLICY gather_guest_request_links ON public.guest_message_requests AS RESTRICTIVE FOR ALL TO gather_tenant_runtime
  USING (true)
  WITH CHECK (
    EXISTS (SELECT FROM public.messages AS message
      WHERE message.id = guest_message_requests.message_id AND message.conversation_id = guest_message_requests.conversation_id)
    AND (assistant_message_id IS NULL OR EXISTS (
      SELECT FROM public.messages AS message
      WHERE message.id = guest_message_requests.assistant_message_id AND message.conversation_id = guest_message_requests.conversation_id
    ))
  );

CREATE POLICY gather_knowledge_media ON public.catalog_knowledge AS RESTRICTIVE FOR ALL TO gather_tenant_runtime
  USING (true)
  WITH CHECK (
    media_id IS NULL OR EXISTS (SELECT FROM public.media_assets AS asset WHERE asset.id = catalog_knowledge.media_id)
  );

CREATE POLICY gather_notification_source ON public.notifications AS RESTRICTIVE FOR INSERT TO gather_tenant_runtime
  WITH CHECK (
    (organizer_id IS NULL OR EXISTS (
      SELECT FROM public.organizer_memberships AS membership WHERE membership.user_id = notifications.recipient_user_id
    ))
    AND CASE type
      WHEN 'booking_request_created' THEN EXISTS (SELECT FROM public.booking_requests AS source WHERE source.id = notifications.source_event_id)
      WHEN 'booking_status_updated' THEN EXISTS (SELECT FROM public.booking_request_status_history AS source WHERE source.id = notifications.source_event_id)
      WHEN 'quotation_sent' THEN EXISTS (SELECT FROM public.quotations AS source WHERE source.id = notifications.source_event_id)
      WHEN 'human_review_requested' THEN EXISTS (SELECT FROM public.messages AS source WHERE source.id = notifications.source_event_id)
      ELSE false
    END
  );

CREATE POLICY gather_audit_source ON public.audit_events AS RESTRICTIVE FOR INSERT TO gather_tenant_runtime
  WITH CHECK (
    CASE entity_type
      WHEN 'booking_request' THEN EXISTS (SELECT FROM public.booking_requests AS source WHERE source.id = audit_events.entity_id)
      WHEN 'quotation' THEN EXISTS (SELECT FROM public.quotations AS source WHERE source.id = audit_events.entity_id)
      ELSE false
    END
  );

CREATE POLICY gather_job_source ON public.background_jobs AS RESTRICTIVE FOR ALL TO gather_tenant_runtime
  USING (true)
  WITH CHECK (
    CASE type
      WHEN 'embed_package' THEN EXISTS (
        SELECT FROM public.packages AS source WHERE source.id = (background_jobs.payload->>'packageId')::uuid
      )
      WHEN 'embed_service' THEN EXISTS (
        SELECT FROM public.services AS source WHERE source.id = (background_jobs.payload->>'serviceId')::uuid
      )
      WHEN 'process_image_message' THEN EXISTS (
        SELECT FROM public.messages AS source
        WHERE source.id = (background_jobs.payload->>'messageId')::uuid
          AND source.conversation_id = (background_jobs.payload->>'conversationId')::uuid
      )
      ELSE false
    END
  );

-- Neither tenant requests nor their database role can grant membership
-- directly. Attaching a customer to a booking/thread enrolls that customer in
-- the record's organizer and preserves a previously provisioned admin role.
CREATE FUNCTION gather_organizer_access.enroll_record_customer()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.organizer_memberships (organizer_id, user_id, role)
  VALUES (NEW.organizer_id, NEW.customer_id, 'customer')
  ON CONFLICT (organizer_id, user_id) DO NOTHING;

  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION gather_organizer_access.enroll_record_customer() FROM PUBLIC;

CREATE TRIGGER gather_enroll_booking_customer
  AFTER INSERT OR UPDATE OF organizer_id, customer_id ON public.booking_requests
  FOR EACH ROW WHEN (NEW.organizer_id IS NOT NULL AND NEW.customer_id IS NOT NULL)
  EXECUTE FUNCTION gather_organizer_access.enroll_record_customer();

CREATE TRIGGER gather_enroll_conversation_customer
  AFTER INSERT OR UPDATE OF organizer_id, customer_id ON public.conversations
  FOR EACH ROW WHEN (NEW.organizer_id IS NOT NULL AND NEW.customer_id IS NOT NULL)
  EXECUTE FUNCTION gather_organizer_access.enroll_record_customer();

CREATE FUNCTION gather_organizer_access.create_agent_settings()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.ai_agent_settings (organizer_id, id, display_name)
  VALUES (NEW.id, 1, 'Event assistant');
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION gather_organizer_access.create_agent_settings() FROM PUBLIC;

CREATE TRIGGER gather_create_agent_settings
  AFTER INSERT ON public.organizers
  FOR EACH ROW EXECUTE FUNCTION gather_organizer_access.create_agent_settings();

COMMIT;
