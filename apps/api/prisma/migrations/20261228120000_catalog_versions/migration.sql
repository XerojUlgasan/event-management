BEGIN;

-- This release starts with an empty catalog and booking database. Do not
-- silently reinterpret existing selections or delivered quotation lines.
DROP TRIGGER private_packages_clear_day_decisions ON public.packages;


CREATE TABLE public.venue_versions (
  LIKE public.venues INCLUDING DEFAULTS INCLUDING CONSTRAINTS
);
ALTER TABLE public.venue_versions
  DROP COLUMN slug,
  DROP COLUMN updated_at,
  DROP COLUMN archived_at,
  DROP COLUMN thumbnail_media_id,
  DROP COLUMN gallery_media_ids,
  ADD COLUMN venue_id uuid NOT NULL,
  ADD COLUMN version_no integer NOT NULL CHECK (version_no > 0),
  ADD PRIMARY KEY (id),
  ADD CONSTRAINT venue_versions_number_key UNIQUE (venue_id, version_no),
  ADD CONSTRAINT venue_versions_item_key UNIQUE (venue_id, id),
  ADD CONSTRAINT venue_versions_scope_key UNIQUE (organizer_id, venue_id, id),
  ADD CONSTRAINT venue_versions_owner_fkey FOREIGN KEY (organizer_id, venue_id)
    REFERENCES public.venues (organizer_id, id) ON DELETE RESTRICT,
  ALTER COLUMN organizer_id DROP DEFAULT;

ALTER TABLE public.venues
  DROP COLUMN published_at,
  DROP COLUMN name,
  DROP COLUMN description,
  DROP COLUMN location,
  DROP COLUMN max_guests,
  DROP COLUMN fixed_price_pesos,
  DROP COLUMN included_minutes,
  DROP COLUMN overtime_rate_minor,
  DROP COLUMN setup_minutes,
  DROP COLUMN cleanup_minutes,
  DROP COLUMN house_rules,
  ADD COLUMN deleted_at timestamptz(6),
  ADD COLUMN current_version_id uuid NOT NULL,
  ADD CONSTRAINT venues_current_version_fkey
    FOREIGN KEY (id, current_version_id)
    REFERENCES public.venue_versions (venue_id, id)
    DEFERRABLE INITIALLY DEFERRED;
DROP INDEX public.venues_organizer_id_slug_key;
CREATE UNIQUE INDEX venues_organizer_id_slug_key ON public.venues (organizer_id, slug)
  WHERE deleted_at IS NULL;

CREATE TABLE public.service_versions (
  LIKE public.services INCLUDING DEFAULTS INCLUDING CONSTRAINTS
);
ALTER TABLE public.service_versions
  DROP COLUMN slug,
  DROP COLUMN updated_at,
  DROP COLUMN archived_at,
  DROP COLUMN thumbnail_media_id,
  DROP COLUMN gallery_media_ids,
  ADD COLUMN service_id uuid NOT NULL,
  ADD COLUMN version_no integer NOT NULL CHECK (version_no > 0),
  ADD PRIMARY KEY (id),
  ADD CONSTRAINT service_versions_number_key UNIQUE (service_id, version_no),
  ADD CONSTRAINT service_versions_item_key UNIQUE (service_id, id),
  ADD CONSTRAINT service_versions_scope_key UNIQUE (organizer_id, service_id, id),
  ADD CONSTRAINT service_versions_owner_fkey FOREIGN KEY (organizer_id, service_id)
    REFERENCES public.services (organizer_id, id) ON DELETE RESTRICT,
  ALTER COLUMN organizer_id DROP DEFAULT;

ALTER TABLE public.services
  DROP COLUMN name,
  DROP COLUMN description,
  DROP COLUMN category,
  DROP COLUMN provider_type,
  DROP COLUMN available_quantity,
  DROP COLUMN available_unit,
  DROP COLUMN minimum_lead_days,
  DROP COLUMN pricing_mode,
  DROP COLUMN base_price_minor,
  DROP COLUMN included_pax,
  DROP COLUMN included_minutes,
  DROP COLUMN extra_pax_rate_minor,
  DROP COLUMN extra_hour_rate_minor,
  DROP COLUMN maximum_pax,
  DROP COLUMN maximum_minutes,
  DROP COLUMN published_at,
  DROP COLUMN minimum_pax,
  DROP COLUMN rate_unit,
  DROP COLUMN event_type,
  ADD COLUMN deleted_at timestamptz(6),
  ADD COLUMN current_version_id uuid NOT NULL,
  ADD CONSTRAINT services_current_version_fkey
    FOREIGN KEY (id, current_version_id)
    REFERENCES public.service_versions (service_id, id)
    DEFERRABLE INITIALLY DEFERRED;
DROP INDEX public.services_organizer_id_slug_key;
CREATE UNIQUE INDEX services_organizer_id_slug_key ON public.services (organizer_id, slug)
  WHERE deleted_at IS NULL;

CREATE TABLE public.package_versions (
  LIKE public.packages INCLUDING DEFAULTS INCLUDING CONSTRAINTS
);
ALTER TABLE public.package_versions
  DROP COLUMN slug,
  DROP COLUMN updated_at,
  DROP COLUMN archived_at,
  DROP COLUMN thumbnail_media_id,
  DROP COLUMN gallery_media_ids,
  DROP COLUMN package_type,
  DROP COLUMN custom_for_booking_request_id,
  ADD COLUMN package_id uuid NOT NULL,
  ADD COLUMN version_no integer NOT NULL CHECK (version_no > 0),
  ADD PRIMARY KEY (id),
  ADD CONSTRAINT package_versions_number_key UNIQUE (package_id, version_no),
  ADD CONSTRAINT package_versions_item_key UNIQUE (package_id, id),
  ADD CONSTRAINT package_versions_scope_key UNIQUE (organizer_id, package_id, id),
  ADD CONSTRAINT package_versions_owner_fkey FOREIGN KEY (organizer_id, package_id)
    REFERENCES public.packages (organizer_id, id) ON DELETE RESTRICT,
  ALTER COLUMN organizer_id DROP DEFAULT,
  ALTER COLUMN published_at DROP DEFAULT,
  ADD COLUMN venue_version_id uuid,
  ADD CONSTRAINT package_versions_venue_pin_check
    CHECK ((venue_id IS NULL) = (venue_version_id IS NULL)),
  ADD CONSTRAINT package_versions_venue_version_fkey
    FOREIGN KEY (organizer_id, venue_id, venue_version_id)
    REFERENCES public.venue_versions (organizer_id, venue_id, id) ON DELETE RESTRICT;

ALTER TABLE public.packages
  DROP COLUMN name,
  DROP COLUMN description,
  DROP COLUMN max_guests,
  DROP COLUMN price,
  DROP COLUMN published_at,
  DROP COLUMN addons,
  DROP COLUMN event_type,
  DROP COLUMN duration_minutes,
  DROP COLUMN default_down_payment_minor,
  DROP COLUMN venue_id,
  DROP COLUMN venue_is_optional,
  DROP COLUMN contents,
  ADD COLUMN deleted_at timestamptz(6),
  ADD COLUMN current_version_id uuid NOT NULL,
  ADD CONSTRAINT packages_current_version_fkey
    FOREIGN KEY (id, current_version_id)
    REFERENCES public.package_versions (package_id, id)
    DEFERRABLE INITIALLY DEFERRED;
DROP INDEX public.packages_organizer_id_slug_key;
CREATE UNIQUE INDEX packages_organizer_id_slug_key ON public.packages (organizer_id, slug)
  WHERE deleted_at IS NULL;

ALTER TABLE public.packages ADD CONSTRAINT packages_type_owner_check CHECK (
  (package_type = 'catalog') = (custom_for_booking_request_id IS NULL)
);

ALTER TABLE public.package_services RENAME TO package_version_services;
ALTER TABLE public.package_version_services
  DROP CONSTRAINT package_services_pkey,
  DROP CONSTRAINT package_services_package_fkey,
  DROP CONSTRAINT package_services_service_fkey,
  ADD COLUMN package_version_id uuid NOT NULL,
  ADD COLUMN service_version_id uuid NOT NULL,
  ADD CONSTRAINT package_version_services_pkey PRIMARY KEY (package_version_id, service_id),
  ADD CONSTRAINT package_version_services_package_fkey
    FOREIGN KEY (organizer_id, package_id, package_version_id)
    REFERENCES public.package_versions (organizer_id, package_id, id) ON DELETE RESTRICT,
  ADD CONSTRAINT package_version_services_service_fkey
    FOREIGN KEY (organizer_id, service_id, service_version_id)
    REFERENCES public.service_versions (organizer_id, service_id, id) ON DELETE RESTRICT;
ALTER INDEX public.package_services_service_idx RENAME TO package_version_services_service_idx;

CREATE INDEX package_versions_venue_id_idx ON public.package_versions (venue_id)
  WHERE venue_id IS NOT NULL;


ALTER TABLE public.event_days_package
  ADD COLUMN package_version_id uuid NOT NULL,
  ADD CONSTRAINT event_days_package_version_fkey FOREIGN KEY (package_id, package_version_id)
    REFERENCES public.package_versions (package_id, id) ON DELETE RESTRICT;

ALTER TABLE public.event_days_quotations_items
  ADD COLUMN package_version_id uuid,
  ADD CONSTRAINT event_days_quotations_items_package_version_check
    CHECK ((package_id IS NULL) = (package_version_id IS NULL)),
  ADD CONSTRAINT event_days_quotations_items_package_version_fkey
    FOREIGN KEY (package_id, package_version_id)
    REFERENCES public.package_versions (package_id, id) ON DELETE RESTRICT;

ALTER TABLE public.event_days_venue
  ADD COLUMN venue_version_id uuid NOT NULL,
  ADD CONSTRAINT event_days_venue_version_fkey FOREIGN KEY (venue_id, venue_version_id)
    REFERENCES public.venue_versions (venue_id, id) ON DELETE RESTRICT;

ALTER TABLE public.event_days_quotations_items
  ADD COLUMN venue_version_id uuid,
  ADD CONSTRAINT event_days_quotations_items_venue_version_check
    CHECK ((venue_id IS NULL) = (venue_version_id IS NULL)),
  ADD CONSTRAINT event_days_quotations_items_venue_version_fkey
    FOREIGN KEY (venue_id, venue_version_id)
    REFERENCES public.venue_versions (venue_id, id) ON DELETE RESTRICT;

ALTER TABLE public.event_days_services
  ADD COLUMN service_version_id uuid NOT NULL,
  ADD CONSTRAINT event_days_services_version_fkey FOREIGN KEY (service_id, service_version_id)
    REFERENCES public.service_versions (service_id, id) ON DELETE RESTRICT;

ALTER TABLE public.event_days_quotations_items
  ADD COLUMN service_version_id uuid,
  ADD CONSTRAINT event_days_quotations_items_service_version_check
    CHECK ((service_id IS NULL) = (service_version_id IS NULL)),
  ADD CONSTRAINT event_days_quotations_items_service_version_fkey
    FOREIGN KEY (service_id, service_version_id)
    REFERENCES public.service_versions (service_id, id) ON DELETE RESTRICT;


ALTER TABLE public.inquiry_event_briefs
  DROP CONSTRAINT IF EXISTS inquiry_event_briefs_confirmation_check,
  DROP COLUMN rule_snapshot;

ALTER TABLE public.package_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.service_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.venue_versions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.package_versions, public.service_versions, public.venue_versions FROM PUBLIC;
DO $$
DECLARE client_role text;
BEGIN
  FOREACH client_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = client_role) THEN
      EXECUTE format('REVOKE ALL ON public.package_versions, public.service_versions, public.venue_versions FROM %I', client_role);
    END IF;
  END LOOP;
END $$;

CREATE FUNCTION public.reject_catalog_version_change() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'Catalog versions are immutable' USING ERRCODE = '23514';
END $$;

CREATE TRIGGER package_versions_immutable BEFORE UPDATE OR DELETE ON public.package_versions
  FOR EACH ROW EXECUTE FUNCTION public.reject_catalog_version_change();
CREATE TRIGGER service_versions_immutable BEFORE UPDATE OR DELETE ON public.service_versions
  FOR EACH ROW EXECUTE FUNCTION public.reject_catalog_version_change();
CREATE TRIGGER venue_versions_immutable BEFORE UPDATE OR DELETE ON public.venue_versions
  FOR EACH ROW EXECUTE FUNCTION public.reject_catalog_version_change();
CREATE TRIGGER package_version_services_immutable BEFORE UPDATE OR DELETE ON public.package_version_services
  FOR EACH ROW EXECUTE FUNCTION public.reject_catalog_version_change();

-- References and soft deletion serialize on the catalog identity row.
CREATE FUNCTION public.lock_active_catalog_reference(catalog regclass, item_id uuid) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE locked_id uuid;
BEGIN
  IF item_id IS NULL THEN RETURN; END IF;
  EXECUTE format('SELECT id FROM %s WHERE id = $1 AND deleted_at IS NULL FOR SHARE', catalog)
    INTO locked_id USING item_id;
  IF locked_id IS NULL THEN
    RAISE EXCEPTION 'Catalog item is missing or deleted' USING ERRCODE = '23503';
  END IF;
END $$;

CREATE FUNCTION public.enforce_active_catalog_reference() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF TG_TABLE_NAME IN ('event_days_package', 'event_days_quotations_items', 'package_version_services') THEN
    PERFORM public.lock_active_catalog_reference('public.packages', NEW.package_id);
  END IF;
  IF TG_TABLE_NAME IN ('event_days_venue', 'event_days_quotations_items', 'package_versions') THEN
    PERFORM public.lock_active_catalog_reference('public.venues', NEW.venue_id);
  END IF;
  IF TG_TABLE_NAME IN ('event_days_services', 'event_days_quotations_items', 'package_version_services') THEN
    PERFORM public.lock_active_catalog_reference('public.services', NEW.service_id);
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER event_days_package_active_catalog BEFORE INSERT OR UPDATE OF package_id ON public.event_days_package
  FOR EACH ROW EXECUTE FUNCTION public.enforce_active_catalog_reference();
CREATE TRIGGER event_days_venue_active_catalog BEFORE INSERT OR UPDATE OF venue_id ON public.event_days_venue
  FOR EACH ROW EXECUTE FUNCTION public.enforce_active_catalog_reference();
CREATE TRIGGER event_days_services_active_catalog BEFORE INSERT OR UPDATE OF service_id ON public.event_days_services
  FOR EACH ROW EXECUTE FUNCTION public.enforce_active_catalog_reference();
CREATE TRIGGER quotation_item_active_catalog
  BEFORE INSERT OR UPDATE OF package_id, venue_id, service_id ON public.event_days_quotations_items
  FOR EACH ROW EXECUTE FUNCTION public.enforce_active_catalog_reference();
CREATE TRIGGER package_versions_active_catalog BEFORE INSERT ON public.package_versions
  FOR EACH ROW EXECUTE FUNCTION public.enforce_active_catalog_reference();
CREATE TRIGGER package_version_services_active_catalog BEFORE INSERT ON public.package_version_services
  FOR EACH ROW EXECUTE FUNCTION public.enforce_active_catalog_reference();

CREATE FUNCTION public.enforce_catalog_soft_delete() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE referenced boolean;
BEGIN
  IF TG_TABLE_NAME = 'packages' THEN
    referenced := EXISTS (SELECT FROM public.event_days_package WHERE package_id = OLD.id)
      OR EXISTS (SELECT FROM public.event_days_quotations_items WHERE package_id = OLD.id);
  ELSIF TG_TABLE_NAME = 'services' THEN
    referenced := EXISTS (SELECT FROM public.event_days_services WHERE service_id = OLD.id)
      OR EXISTS (SELECT FROM public.event_days_quotations_items WHERE service_id = OLD.id)
      OR EXISTS (SELECT FROM public.package_version_services WHERE service_id = OLD.id);
  ELSE
    referenced := EXISTS (SELECT FROM public.event_days_venue WHERE venue_id = OLD.id)
      OR EXISTS (SELECT FROM public.event_days_quotations_items WHERE venue_id = OLD.id)
      OR EXISTS (SELECT FROM public.package_versions WHERE venue_id = OLD.id);
  END IF;
  IF referenced THEN
    RAISE EXCEPTION 'Referenced catalog items cannot be deleted' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER packages_check_soft_delete BEFORE UPDATE OF deleted_at ON public.packages
  FOR EACH ROW WHEN (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL)
  EXECUTE FUNCTION public.enforce_catalog_soft_delete();
CREATE TRIGGER services_check_soft_delete BEFORE UPDATE OF deleted_at ON public.services
  FOR EACH ROW WHEN (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL)
  EXECUTE FUNCTION public.enforce_catalog_soft_delete();
CREATE TRIGGER venues_check_soft_delete BEFORE UPDATE OF deleted_at ON public.venues
  FOR EACH ROW WHEN (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL)
  EXECUTE FUNCTION public.enforce_catalog_soft_delete();

REVOKE ALL ON FUNCTION public.lock_active_catalog_reference(regclass, uuid),
  public.enforce_active_catalog_reference(), public.enforce_catalog_soft_delete(),
  public.reject_catalog_version_change() FROM PUBLIC;
DO $$
DECLARE client_role text;
BEGIN
  FOREACH client_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = client_role) THEN
      EXECUTE format(
        'REVOKE ALL ON FUNCTION public.lock_active_catalog_reference(regclass, uuid),
          public.enforce_active_catalog_reference(), public.enforce_catalog_soft_delete(),
          public.reject_catalog_version_change() FROM %I', client_role);
    END IF;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.event_day_decision_scope(day_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT jsonb_build_object(
    'date', d.event_date,
    'start', extract(epoch FROM d.starts_at),
    'end', extract(epoch FROM d.ends_at),
    'timezone', b.time_zone,
    'guests', d.guest_count,
    'setup', d.setup,
    'notes', d.notes,
    'venue', (SELECT jsonb_build_array(venue_id, venue_version_id, notes, excess_minutes)
      FROM public.event_days_venue WHERE event_day_id = d.id),
    'package', (SELECT jsonb_build_array(package_id, package_version_id, notes, addon_quantities)
      FROM public.event_days_package WHERE event_day_id = d.id),
    'services', (SELECT coalesce(jsonb_agg(
        jsonb_build_array(service_id, service_version_id, requested_hours, requested_pax, notes)
        ORDER BY service_id), '[]'::jsonb)
      FROM public.event_days_services WHERE event_day_id = d.id)
  )
  FROM public.event_days d JOIN public.booking_requests b ON b.id = d.booking_request_id
  WHERE d.id = day_id
$$;

COMMIT;
