-- New enum values cannot be used in the transaction that adds them.
ALTER TYPE public.catalog_event_type ADD VALUE IF NOT EXISTS 'Christening';
ALTER TYPE public.catalog_event_type ADD VALUE IF NOT EXISTS 'Graduation';
ALTER TYPE public.catalog_event_type ADD VALUE IF NOT EXISTS 'Other';

BEGIN;

ALTER TABLE public.packages
  ADD COLUMN gallery_media_ids uuid[] NOT NULL DEFAULT '{}',
  ADD COLUMN addons jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD CONSTRAINT packages_addons_array CHECK (jsonb_typeof(addons) = 'array');

ALTER TABLE public.venues
  ADD COLUMN gallery_media_ids uuid[] NOT NULL DEFAULT '{}';

ALTER TABLE public.services
  ADD COLUMN gallery_media_ids uuid[] NOT NULL DEFAULT '{}',
  ADD COLUMN minimum_pax integer,
  ADD COLUMN rate_unit text,
  ADD CONSTRAINT services_minimum_pax_positive
    CHECK (minimum_pax IS NULL OR minimum_pax > 0),
  ADD CONSTRAINT services_maximum_pax_covers_minimum
    CHECK (maximum_pax IS NULL OR minimum_pax IS NULL OR maximum_pax >= minimum_pax),
  ADD CONSTRAINT services_rate_unit_check
    CHECK (rate_unit IS NULL OR (pricing_mode = 'rate' AND rate_unit IN ('pax', 'hour'))),
  -- Included amounts are hidden and unused outside base-plus-excess pricing.
  DROP CONSTRAINT services_maximum_pax_covers_included,
  DROP CONSTRAINT services_maximum_minutes_covers_included,
  ADD CONSTRAINT services_maximum_pax_covers_included
    CHECK (pricing_mode <> 'base_excess' OR maximum_pax IS NULL OR included_pax IS NULL OR maximum_pax >= included_pax),
  ADD CONSTRAINT services_maximum_minutes_covers_included
    CHECK (pricing_mode <> 'base_excess' OR maximum_minutes IS NULL OR included_minutes IS NULL OR maximum_minutes >= included_minutes);

-- Media reference guards search galleries by containment.
CREATE INDEX packages_gallery_media_ids_idx
  ON public.packages USING gin (gallery_media_ids);
CREATE INDEX services_gallery_media_ids_idx
  ON public.services USING gin (gallery_media_ids);
CREATE INDEX venues_gallery_media_ids_idx
  ON public.venues USING gin (gallery_media_ids);

COMMIT;
