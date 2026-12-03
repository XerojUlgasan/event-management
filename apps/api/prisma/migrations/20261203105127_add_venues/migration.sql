BEGIN;

-- Restore venue listings after the historical catalog removal.
CREATE TABLE "venues" (
    "organizer_id" UUID NOT NULL DEFAULT (NULLIF(current_setting('clemora.organizer_id'::text, true), ''::text))::uuid,
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "published_at" TIMESTAMPTZ(6),
    "archived_at" TIMESTAMPTZ(6),
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "location" TEXT,
    "max_guests" INTEGER,
    "canvas" JSONB NOT NULL DEFAULT '[]',
    "thumbnail_media_id" UUID,

    CONSTRAINT "venues_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "venues_max_guests_positive" CHECK ("max_guests" > 0),
    CONSTRAINT "venues_canvas_array" CHECK (jsonb_typeof("canvas") = 'array')
);

-- CreateIndex
CREATE INDEX "venues_organizer_id_thumbnail_media_id_idx" ON "venues"("organizer_id", "thumbnail_media_id");

-- CreateIndex
CREATE INDEX "venues_canvas_idx" ON "venues" USING GIN ("canvas" jsonb_path_ops);

-- CreateIndex
CREATE UNIQUE INDEX "venues_organizer_id_slug_key" ON "venues"("organizer_id", "slug");

-- AddForeignKey
ALTER TABLE "venues" ADD CONSTRAINT "venues_organizer_id_fkey" FOREIGN KEY ("organizer_id") REFERENCES "organizers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "venues" ADD CONSTRAINT "venues_organizer_id_thumbnail_media_id_fkey" FOREIGN KEY ("organizer_id", "thumbnail_media_id") REFERENCES "media_assets"("organizer_id", "id") ON DELETE SET NULL ("thumbnail_media_id") ON UPDATE NO ACTION;

ALTER TABLE "venues" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "venues" FROM PUBLIC;
DO $$
DECLARE client_role text;
BEGIN
  FOREACH client_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = client_role) THEN
      EXECUTE format('REVOKE ALL ON TABLE public.venues FROM %I', client_role);
    END IF;
  END LOOP;
END $$;

COMMIT;
