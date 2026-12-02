BEGIN;

-- Clear global configuration placeholders from earlier migrations before requiring organizer ownership.
DELETE FROM ai_agent_settings;
DELETE FROM business_information;

ALTER TABLE "conversations" DROP CONSTRAINT "conversations_booking_request_id_fkey";

ALTER TABLE "conversations" DROP CONSTRAINT "conversations_guest_identity_id_fkey";

ALTER TABLE "conversations" DROP CONSTRAINT "conversations_claimed_guest_identity_id_fkey";

ALTER TABLE "packages" DROP CONSTRAINT "packages_custom_for_booking_request_id_fkey";

ALTER TABLE "packages" DROP CONSTRAINT "packages_thumbnail_media_id_fkey";

ALTER TABLE "services" DROP CONSTRAINT "services_thumbnail_media_id_fkey";

ALTER TABLE "media_assets" DROP CONSTRAINT "media_assets_showcase_record_id_fkey";

ALTER TABLE "booking_requests" DROP CONSTRAINT "booking_requests_package_id_fkey";

ALTER TABLE "showcase_records" DROP CONSTRAINT "showcase_records_cover_fkey";

ALTER TABLE "notifications" DROP CONSTRAINT "notifications_recipient_source_event_key";

DROP INDEX "packages_slug_key";

DROP INDEX "services_slug_key";

DROP INDEX "guest_chat_identities_token_hash_key";

ALTER TABLE "showcase_records" DROP CONSTRAINT "showcase_records_slug_key";

ALTER TABLE "conversations" ADD COLUMN "organizer_id" UUID NOT NULL DEFAULT (NULLIF(current_setting('clemora.organizer_id'::text, true), ''::text))::uuid;

ALTER TABLE "background_jobs" ADD COLUMN "organizer_id" UUID NOT NULL DEFAULT (NULLIF(current_setting('clemora.organizer_id'::text, true), ''::text))::uuid;

ALTER TABLE "notifications" ADD COLUMN "organizer_id" UUID NOT NULL DEFAULT (NULLIF(current_setting('clemora.organizer_id'::text, true), ''::text))::uuid;

ALTER TABLE "packages" ADD COLUMN "organizer_id" UUID NOT NULL DEFAULT (NULLIF(current_setting('clemora.organizer_id'::text, true), ''::text))::uuid;

ALTER TABLE "services" ADD COLUMN "organizer_id" UUID NOT NULL DEFAULT (NULLIF(current_setting('clemora.organizer_id'::text, true), ''::text))::uuid;

ALTER TABLE "media_assets" ADD COLUMN "organizer_id" UUID NOT NULL DEFAULT (NULLIF(current_setting('clemora.organizer_id'::text, true), ''::text))::uuid;

ALTER TABLE "supporting_documents" ADD COLUMN "organizer_id" UUID NOT NULL DEFAULT (NULLIF(current_setting('clemora.organizer_id'::text, true), ''::text))::uuid;

ALTER TABLE "audit_events" ADD COLUMN "organizer_id" UUID NOT NULL DEFAULT (NULLIF(current_setting('clemora.organizer_id'::text, true), ''::text))::uuid;

ALTER TABLE "booking_requests" ADD COLUMN "organizer_id" UUID NOT NULL DEFAULT (NULLIF(current_setting('clemora.organizer_id'::text, true), ''::text))::uuid;

ALTER TABLE "ai_agent_settings" DROP CONSTRAINT "ai_agent_settings_pkey",
ADD COLUMN "organizer_id" UUID NOT NULL DEFAULT (NULLIF(current_setting('clemora.organizer_id'::text, true), ''::text))::uuid,
ALTER COLUMN "id" SET DEFAULT 1,
ADD CONSTRAINT "ai_agent_settings_pkey" PRIMARY KEY ("organizer_id", "id");

ALTER TABLE "business_information" DROP CONSTRAINT "business_information_pkey",
ADD COLUMN "organizer_id" UUID NOT NULL DEFAULT (NULLIF(current_setting('clemora.organizer_id'::text, true), ''::text))::uuid,
ALTER COLUMN "id" SET DEFAULT 1,
ADD CONSTRAINT "business_information_pkey" PRIMARY KEY ("organizer_id", "id");

ALTER TABLE "guest_chat_identities" ADD COLUMN "organizer_id" UUID NOT NULL DEFAULT (NULLIF(current_setting('clemora.organizer_id'::text, true), ''::text))::uuid;

ALTER TABLE "showcase_records" ADD COLUMN "organizer_id" UUID NOT NULL DEFAULT (NULLIF(current_setting('clemora.organizer_id'::text, true), ''::text))::uuid;

CREATE TABLE "organizers" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "organizers_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "organizers_slug_check" CHECK ("slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
    CONSTRAINT "organizers_name_check" CHECK (btrim("name") <> '')
);

CREATE TABLE "organizer_memberships" (
    "organizer_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "role" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "organizer_memberships_pkey" PRIMARY KEY ("organizer_id", "user_id"),
    CONSTRAINT "organizer_memberships_role_check" CHECK ("role" IN ('admin', 'customer'))
);

CREATE UNIQUE INDEX "organizers_slug_key" ON "organizers"("slug");

CREATE INDEX "organizer_memberships_user_id_idx" ON "organizer_memberships"("user_id");

CREATE INDEX "conversations_organizer_id_idx" ON "conversations"("organizer_id");

CREATE UNIQUE INDEX "conversations_organizer_id_booking_request_id_key" ON "conversations"("organizer_id", "booking_request_id");

CREATE INDEX "background_jobs_organizer_id_idx" ON "background_jobs"("organizer_id");

CREATE UNIQUE INDEX "notifications_recipient_source_event_key" ON "notifications"("organizer_id", "recipient_user_id", "type", "source_event_id");

CREATE UNIQUE INDEX "packages_organizer_id_slug_key" ON "packages"("organizer_id", "slug");

CREATE UNIQUE INDEX "packages_organizer_id_id_key" ON "packages"("organizer_id", "id");

CREATE UNIQUE INDEX "packages_organizer_id_custom_for_booking_request_id_key" ON "packages"("organizer_id", "custom_for_booking_request_id");

CREATE UNIQUE INDEX "services_organizer_id_slug_key" ON "services"("organizer_id", "slug");

CREATE UNIQUE INDEX "media_assets_organizer_id_id_key" ON "media_assets"("organizer_id", "id");

CREATE INDEX "supporting_documents_organizer_id_idx" ON "supporting_documents"("organizer_id");

CREATE INDEX "audit_events_organizer_id_idx" ON "audit_events"("organizer_id");

CREATE UNIQUE INDEX "booking_requests_organizer_id_id_key" ON "booking_requests"("organizer_id", "id");

CREATE UNIQUE INDEX "guest_chat_identities_organizer_id_token_hash_key" ON "guest_chat_identities"("organizer_id", "token_hash");

CREATE UNIQUE INDEX "guest_chat_identities_organizer_id_id_key" ON "guest_chat_identities"("organizer_id", "id");

CREATE UNIQUE INDEX "showcase_records_organizer_id_slug_key" ON "showcase_records"("organizer_id", "slug");

CREATE UNIQUE INDEX "showcase_records_organizer_id_id_key" ON "showcase_records"("organizer_id", "id");

ALTER TABLE "organizer_memberships" ADD CONSTRAINT "organizer_memberships_organizer_id_fkey" FOREIGN KEY ("organizer_id") REFERENCES "organizers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "organizer_memberships" ADD CONSTRAINT "organizer_memberships_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

ALTER TABLE "conversations" ADD CONSTRAINT "conversations_organizer_id_fkey" FOREIGN KEY ("organizer_id") REFERENCES "organizers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "conversations" ADD CONSTRAINT "conversations_organizer_id_booking_request_id_fkey" FOREIGN KEY ("organizer_id", "booking_request_id") REFERENCES "booking_requests"("organizer_id", "id") ON DELETE SET NULL ("booking_request_id") ON UPDATE NO ACTION;

ALTER TABLE "conversations" ADD CONSTRAINT "conversations_organizer_id_guest_identity_id_fkey" FOREIGN KEY ("organizer_id", "guest_identity_id") REFERENCES "guest_chat_identities"("organizer_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "conversations" ADD CONSTRAINT "conversations_organizer_id_claimed_guest_identity_id_fkey" FOREIGN KEY ("organizer_id", "claimed_guest_identity_id") REFERENCES "guest_chat_identities"("organizer_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "background_jobs" ADD CONSTRAINT "background_jobs_organizer_id_fkey" FOREIGN KEY ("organizer_id") REFERENCES "organizers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "notifications" ADD CONSTRAINT "notifications_organizer_id_fkey" FOREIGN KEY ("organizer_id") REFERENCES "organizers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "packages" ADD CONSTRAINT "packages_organizer_id_fkey" FOREIGN KEY ("organizer_id") REFERENCES "organizers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "packages" ADD CONSTRAINT "packages_organizer_id_custom_for_booking_request_id_fkey" FOREIGN KEY ("organizer_id", "custom_for_booking_request_id") REFERENCES "booking_requests"("organizer_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "packages" ADD CONSTRAINT "packages_organizer_id_thumbnail_media_id_fkey" FOREIGN KEY ("organizer_id", "thumbnail_media_id") REFERENCES "media_assets"("organizer_id", "id") ON DELETE SET NULL ("thumbnail_media_id") ON UPDATE NO ACTION;

ALTER TABLE "services" ADD CONSTRAINT "services_organizer_id_fkey" FOREIGN KEY ("organizer_id") REFERENCES "organizers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "services" ADD CONSTRAINT "services_organizer_id_thumbnail_media_id_fkey" FOREIGN KEY ("organizer_id", "thumbnail_media_id") REFERENCES "media_assets"("organizer_id", "id") ON DELETE SET NULL ("thumbnail_media_id") ON UPDATE NO ACTION;

ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_organizer_id_fkey" FOREIGN KEY ("organizer_id") REFERENCES "organizers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_organizer_id_showcase_record_id_fkey" FOREIGN KEY ("organizer_id", "showcase_record_id") REFERENCES "showcase_records"("organizer_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "supporting_documents" ADD CONSTRAINT "supporting_documents_organizer_id_fkey" FOREIGN KEY ("organizer_id") REFERENCES "organizers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_organizer_id_fkey" FOREIGN KEY ("organizer_id") REFERENCES "organizers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "booking_requests" ADD CONSTRAINT "booking_requests_organizer_id_fkey" FOREIGN KEY ("organizer_id") REFERENCES "organizers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "booking_requests" ADD CONSTRAINT "booking_requests_organizer_id_package_id_fkey" FOREIGN KEY ("organizer_id", "package_id") REFERENCES "packages"("organizer_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "ai_agent_settings" ADD CONSTRAINT "ai_agent_settings_organizer_id_fkey" FOREIGN KEY ("organizer_id") REFERENCES "organizers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "business_information" ADD CONSTRAINT "business_information_organizer_id_fkey" FOREIGN KEY ("organizer_id") REFERENCES "organizers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "guest_chat_identities" ADD CONSTRAINT "guest_chat_identities_organizer_id_fkey" FOREIGN KEY ("organizer_id") REFERENCES "organizers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "showcase_records" ADD CONSTRAINT "showcase_records_organizer_id_fkey" FOREIGN KEY ("organizer_id") REFERENCES "organizers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "showcase_records" ADD CONSTRAINT "showcase_records_cover_fkey" FOREIGN KEY ("organizer_id", "cover_media_id") REFERENCES "media_assets"("organizer_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- These indexes also enforce tenant-scoped uniqueness for expressions and active jobs.
DROP INDEX packages_name_lower_key;
CREATE UNIQUE INDEX packages_name_lower_key ON packages (organizer_id, lower(name))
  WHERE package_type = 'catalog';
DROP INDEX services_name_lower_key;
CREATE UNIQUE INDEX services_name_lower_key ON services (organizer_id, lower(name));
DROP INDEX background_jobs_pending_type_dedupe_key_key;
CREATE UNIQUE INDEX background_jobs_pending_type_dedupe_key_key
  ON background_jobs (organizer_id, type, dedupe_key)
  WHERE status = 'pending' AND dedupe_key IS NOT NULL;

ALTER TABLE organizers ENABLE ROW LEVEL SECURITY;
ALTER TABLE organizer_memberships ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE organizers, organizer_memberships FROM PUBLIC;
DO $$
DECLARE client_role text;
BEGIN
  FOREACH client_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = client_role) THEN
      EXECUTE format('REVOKE ALL ON TABLE public.organizers, public.organizer_memberships FROM %I', client_role);
    END IF;
  END LOOP;
END $$;

COMMIT;
