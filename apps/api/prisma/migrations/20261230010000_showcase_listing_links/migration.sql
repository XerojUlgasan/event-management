ALTER TABLE "showcase_records"
  ADD COLUMN "listing_links" JSONB NOT NULL DEFAULT '[]'::jsonb;
