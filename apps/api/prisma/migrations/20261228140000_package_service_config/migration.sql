-- A checked row follows its pinned service version. An unchecked row owns its price terms.
ALTER TABLE public.package_version_services
  ADD COLUMN use_standalone_config boolean NOT NULL,
  ADD COLUMN pricing_mode public.service_pricing_mode,
  ADD COLUMN rate_unit text,
  ADD COLUMN base_price_minor bigint,
  ADD CONSTRAINT package_version_services_standalone_check CHECK (
    NOT use_standalone_config OR (
      pricing_mode IS NULL AND rate_unit IS NULL AND base_price_minor IS NULL
      AND included_pax IS NULL AND included_minutes IS NULL
      AND extra_pax_rate_minor IS NULL AND extra_hour_rate_minor IS NULL
      AND NOT allow_extra_guests AND NOT allow_extra_hours
    )
  ),
  ADD CONSTRAINT package_version_services_own_price_check CHECK (
    use_standalone_config OR (
      pricing_mode IS NOT NULL AND base_price_minor IS NOT NULL AND base_price_minor >= 0
    )
  ),
  ADD CONSTRAINT package_version_services_rate_unit_check CHECK (
    (rate_unit IS NOT NULL) = (pricing_mode IS NOT DISTINCT FROM 'rate')
    AND (rate_unit IS NULL OR rate_unit IN ('pax', 'hour'))
  ),
  ADD CONSTRAINT package_version_services_fixed_check CHECK (
    pricing_mode IS DISTINCT FROM 'fixed' OR (
      included_pax IS NULL AND included_minutes IS NULL
      AND extra_pax_rate_minor IS NULL AND extra_hour_rate_minor IS NULL
      AND NOT allow_extra_guests AND NOT allow_extra_hours
    )
  ),
  ADD CONSTRAINT package_version_services_base_excess_check CHECK (
    pricing_mode IS DISTINCT FROM 'base_excess' OR (
      allow_extra_guests = (extra_pax_rate_minor IS NOT NULL)
      AND (NOT allow_extra_guests OR included_pax IS NOT NULL)
      AND allow_extra_hours = (extra_hour_rate_minor IS NOT NULL)
      AND (NOT allow_extra_hours OR included_minutes IS NOT NULL)
    )
  ),
  ADD CONSTRAINT package_version_services_rate_only_check CHECK (
    pricing_mode IS DISTINCT FROM 'rate' OR (
      extra_pax_rate_minor IS NULL AND extra_hour_rate_minor IS NULL
      AND CASE rate_unit
        WHEN 'pax' THEN included_pax IS NOT NULL AND included_minutes IS NULL AND NOT allow_extra_hours
        ELSE included_minutes IS NOT NULL AND included_pax IS NULL AND NOT allow_extra_guests
      END
    )
  );
