BEGIN;

CREATE TYPE public.service_pricing_mode AS ENUM ('fixed', 'base_excess', 'rate');

ALTER TABLE public.packages
  ADD COLUMN duration_minutes integer,
  ADD COLUMN default_down_payment_minor bigint,
  ADD COLUMN venue_id uuid,
  ADD COLUMN venue_is_optional boolean NOT NULL DEFAULT false,
  ADD COLUMN contents jsonb NOT NULL DEFAULT '{"inclusions":[],"exclusions":[]}'::jsonb;

ALTER TABLE public.services
  ADD COLUMN category text,
  ADD COLUMN provider_type text NOT NULL DEFAULT 'in_house',
  ADD COLUMN available_quantity integer,
  ADD COLUMN available_unit text,
  ADD COLUMN minimum_lead_days integer NOT NULL DEFAULT 0,
  ADD COLUMN pricing_mode public.service_pricing_mode NOT NULL DEFAULT 'fixed',
  ADD COLUMN base_price_minor bigint NOT NULL DEFAULT 0,
  ADD COLUMN included_pax integer,
  ADD COLUMN included_minutes integer,
  ADD COLUMN extra_pax_rate_minor bigint,
  ADD COLUMN extra_hour_rate_minor bigint,
  ADD COLUMN maximum_pax integer,
  ADD COLUMN maximum_minutes integer;

ALTER TABLE public.venues
  ADD COLUMN included_minutes integer,
  ADD COLUMN overtime_rate_minor bigint,
  ADD COLUMN setup_minutes integer,
  ADD COLUMN cleanup_minutes integer,
  ADD COLUMN house_rules jsonb NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE public.event_days_services
  ADD COLUMN requested_pax integer;

ALTER TABLE public.packages
  ADD CONSTRAINT packages_duration_minutes_positive
    CHECK (duration_minutes IS NULL OR duration_minutes > 0),
  ADD CONSTRAINT packages_default_down_payment_minor_nonnegative
    CHECK (default_down_payment_minor IS NULL OR default_down_payment_minor >= 0),
  ADD CONSTRAINT packages_venue_optional_requires_venue
    CHECK (venue_is_optional = false OR venue_id IS NOT NULL),
  ADD CONSTRAINT packages_contents_shape
    CHECK (
      jsonb_typeof(contents) = 'object'
      AND jsonb_typeof(contents -> 'inclusions') = 'array'
      AND jsonb_typeof(contents -> 'exclusions') = 'array'
    ),
  ADD CONSTRAINT packages_venue_same_organizer_fkey
    FOREIGN KEY (organizer_id, venue_id)
    REFERENCES public.venues (organizer_id, id) ON DELETE RESTRICT;

CREATE INDEX packages_contents_inclusions_idx
  ON public.packages USING gin ((contents -> 'inclusions') jsonb_path_ops);

ALTER TABLE public.services
  ADD CONSTRAINT services_provider_type_check
    CHECK (provider_type IN ('in_house', 'supplier')),
  ADD CONSTRAINT services_available_quantity_positive
    CHECK (available_quantity IS NULL OR available_quantity > 0),
  ADD CONSTRAINT services_available_unit_requires_quantity
    CHECK (available_quantity IS NULL OR available_unit IS NOT NULL),
  ADD CONSTRAINT services_minimum_lead_days_nonnegative
    CHECK (minimum_lead_days >= 0),
  ADD CONSTRAINT services_base_price_minor_nonnegative
    CHECK (base_price_minor >= 0),
  ADD CONSTRAINT services_included_pax_positive
    CHECK (included_pax IS NULL OR included_pax > 0),
  ADD CONSTRAINT services_included_minutes_positive
    CHECK (included_minutes IS NULL OR included_minutes > 0),
  ADD CONSTRAINT services_extra_pax_rate_minor_nonnegative
    CHECK (extra_pax_rate_minor IS NULL OR extra_pax_rate_minor >= 0),
  ADD CONSTRAINT services_extra_hour_rate_minor_nonnegative
    CHECK (extra_hour_rate_minor IS NULL OR extra_hour_rate_minor >= 0),
  ADD CONSTRAINT services_maximum_pax_positive
    CHECK (maximum_pax IS NULL OR maximum_pax > 0),
  ADD CONSTRAINT services_maximum_minutes_positive
    CHECK (maximum_minutes IS NULL OR maximum_minutes > 0),
  ADD CONSTRAINT services_maximum_pax_covers_included
    CHECK (maximum_pax IS NULL OR included_pax IS NULL OR maximum_pax >= included_pax),
  ADD CONSTRAINT services_maximum_minutes_covers_included
    CHECK (maximum_minutes IS NULL OR included_minutes IS NULL OR maximum_minutes >= included_minutes);

ALTER TABLE public.venues
  ADD CONSTRAINT venues_included_minutes_positive
    CHECK (included_minutes IS NULL OR included_minutes > 0),
  ADD CONSTRAINT venues_overtime_rate_minor_nonnegative
    CHECK (overtime_rate_minor IS NULL OR overtime_rate_minor >= 0),
  ADD CONSTRAINT venues_setup_minutes_nonnegative
    CHECK (setup_minutes IS NULL OR setup_minutes >= 0),
  ADD CONSTRAINT venues_cleanup_minutes_nonnegative
    CHECK (cleanup_minutes IS NULL OR cleanup_minutes >= 0),
  ADD CONSTRAINT venues_house_rules_array
    CHECK (jsonb_typeof(house_rules) = 'array');

ALTER TABLE public.event_days_services
  ADD CONSTRAINT event_days_services_requested_pax_positive
    CHECK (requested_pax IS NULL OR requested_pax > 0);

COMMIT;
