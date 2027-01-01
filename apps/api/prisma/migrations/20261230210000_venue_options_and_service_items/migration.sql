BEGIN;

-- Fresh test databases only. Never invent a capacity for an existing venue.
ALTER TABLE public.venue_versions
  ALTER COLUMN max_guests SET NOT NULL,
  ADD CONSTRAINT venue_capacity_positive CHECK (max_guests > 0);

ALTER TABLE public.package_versions
  ADD CONSTRAINT package_versions_organizer_id_key UNIQUE (organizer_id, id);

CREATE TABLE public.package_version_venues (
  organizer_id uuid NOT NULL,
  package_version_id uuid NOT NULL,
  venue_id uuid NOT NULL,
  venue_version_id uuid NOT NULL,
  sort_order integer NOT NULL CHECK (sort_order >= 0),
  PRIMARY KEY (package_version_id, venue_id),
  CONSTRAINT package_version_venues_order_key UNIQUE (package_version_id, sort_order),
  CONSTRAINT package_version_venues_package_fkey FOREIGN KEY (organizer_id, package_version_id)
    REFERENCES public.package_versions (organizer_id, id) ON DELETE RESTRICT,
  CONSTRAINT package_version_venues_venue_fkey FOREIGN KEY (organizer_id, venue_id, venue_version_id)
    REFERENCES public.venue_versions (organizer_id, venue_id, id) ON DELETE RESTRICT
);
CREATE INDEX package_version_venues_venue_idx ON public.package_version_venues (organizer_id, venue_id);
ALTER TABLE public.package_version_venues ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.package_version_venues FROM PUBLIC;
DO $$
DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated') LOOP
    EXECUTE format('REVOKE ALL ON public.package_version_venues FROM %I', role_name);
  END LOOP;
END $$;

ALTER TABLE public.service_versions
  ADD COLUMN addons jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(addons) = 'array'
    AND NOT jsonb_path_exists(addons, '$[*] ? (@.unit != "item" || !exists(@.unit))')),
  ADD COLUMN contents jsonb NOT NULL DEFAULT '{"inclusions":[],"exclusions":[]}'
    CHECK (contents ?& ARRAY['inclusions','exclusions'] AND jsonb_typeof(contents->'inclusions') = 'array'
      AND jsonb_typeof(contents->'exclusions') = 'array');

ALTER TABLE public.event_days ADD COLUMN venue_kind text
  CHECK (venue_kind IN ('none','included','separate'));
ALTER TABLE public.event_days_services ADD COLUMN addon_quantities jsonb NOT NULL DEFAULT '[]'
  CHECK (jsonb_typeof(addon_quantities) = 'array');

ALTER TABLE public.event_days_quotations_items DROP CONSTRAINT quotation_item_part_check,
  ADD CONSTRAINT quotation_item_part_check CHECK (
    CASE item_type
      WHEN 'package' THEN part IS NULL OR part IN ('base','guests','hours','item')
      WHEN 'venue' THEN part IS NULL OR part IN ('base','overtime')
      WHEN 'service' THEN part IS NULL OR part IN ('base','guests','hours','item')
      ELSE part IS NULL
    END AND ((addon_id IS NOT NULL) = coalesce(
      (item_type = 'package' AND part IN ('hours','item')) OR
      (item_type = 'service' AND part = 'item'), false))
  );

COMMIT;
