-- Existing package links always meant included, even when base_price_minor
-- stored a copy of the standalone price or a rate.
ALTER TABLE public.package_version_services
  ADD COLUMN add_price_minor bigint NOT NULL DEFAULT 0,
  ADD CONSTRAINT package_version_services_add_price_check
    CHECK (add_price_minor BETWEEN 0 AND 9007199254740991),
  -- Version rows are immutable. Preserve old terms but enforce the new
  -- package configuration on every new version.
  ADD CONSTRAINT package_version_services_valid_custom_check
    CHECK (use_standalone_config OR (pricing_mode = 'base_excess' AND base_price_minor = 0)) NOT VALID;
