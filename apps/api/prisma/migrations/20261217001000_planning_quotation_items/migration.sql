BEGIN;

-- Historical rows keep their original items and separate package base.
ALTER FUNCTION public.clemora_quotation_items_valid(jsonb)
  RENAME TO clemora_legacy_quotation_items_valid;

CREATE FUNCTION public.clemora_quotation_items_valid(items jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog AS $$
DECLARE
  item jsonb;
  pricing jsonb;
  field text;
  value numeric;
  amount numeric;
  total_hours numeric;
  billable_hours numeric;
  included_hours numeric;
  fixed_price numeric;
  hourly_rate numeric;
  item_type text;
  item_key text;
  ids text[] := ARRAY[]::text[];
  charges text[] := ARRAY[]::text[];
  day_count integer;
  uuid_pattern constant text := '^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$';
BEGIN
  IF jsonb_typeof(items) IS DISTINCT FROM 'array' THEN RETURN false; END IF;
  IF jsonb_array_length(items) > 100 THEN RETURN false; END IF;
  IF NOT jsonb_path_exists(items, '$[*] ? (exists(@.type))') THEN
    RETURN public.clemora_legacy_quotation_items_valid(items);
  END IF;

  FOR item IN SELECT element FROM jsonb_array_elements(items) AS e(element) LOOP
    IF jsonb_typeof(item) IS DISTINCT FROM 'object' OR
       NOT (item ?& ARRAY['id','type','catalogItemId','description','eventDayIds','direction','amountMinor']) OR
       item - ARRAY['id','type','catalogItemId','description','eventDayIds','direction','amountMinor','pricing'] <> '{}'::jsonb
    THEN RETURN false; END IF;

    item_type := item->>'type';
    IF item_type IS NULL OR item_type NOT IN ('package','venue','service','adjustment') OR
       jsonb_typeof(item->'id') IS DISTINCT FROM 'string' OR NOT (item->>'id' ~ uuid_pattern) OR
       lower(item->>'id') = ANY(ids) OR
       jsonb_typeof(item->'description') IS DISTINCT FROM 'string' OR
       length(btrim(item->>'description')) NOT BETWEEN 1 AND 4000 OR
       jsonb_typeof(item->'eventDayIds') IS DISTINCT FROM 'array'
    THEN RETURN false; END IF;
    ids := array_append(ids, lower(item->>'id'));

    day_count := jsonb_array_length(item->'eventDayIds');
    IF EXISTS (
      SELECT 1 FROM jsonb_array_elements(item->'eventDayIds') AS days(day)
      WHERE jsonb_typeof(day) IS DISTINCT FROM 'string' OR NOT ((day #>> '{}') ~ uuid_pattern)
    ) OR day_count <> (
      SELECT count(DISTINCT lower(day)) FROM jsonb_array_elements_text(item->'eventDayIds') AS days(day)
    ) THEN RETURN false; END IF;

    IF item->'amountMinor' <> 'null'::jsonb AND jsonb_typeof(item->'amountMinor') IS DISTINCT FROM 'number' THEN RETURN false; END IF;
    amount := (item->>'amountMinor')::numeric;
    IF amount <> trunc(amount) OR amount < 0 OR amount > 2147483647 THEN RETURN false; END IF;

    IF item_type = 'adjustment' THEN
      IF item->'catalogItemId' <> 'null'::jsonb OR
         item->>'direction' IS NULL OR item->>'direction' NOT IN ('add','deduct') OR
         item ? 'pricing' OR amount IS NULL OR amount = 0
      THEN RETURN false; END IF;
      CONTINUE;
    END IF;

    IF jsonb_typeof(item->'catalogItemId') IS DISTINCT FROM 'string' OR NOT (item->>'catalogItemId' ~ uuid_pattern) OR
       item->>'direction' IS DISTINCT FROM 'add'
    THEN RETURN false; END IF;

    IF item_type = 'venue' AND day_count <> 1 THEN RETURN false; END IF;
    item_key := CASE item_type
      WHEN 'package' THEN item_type
      WHEN 'venue' THEN item_type || ':' || lower(item->'eventDayIds'->>0)
      ELSE item_type || ':' || lower(item->>'catalogItemId')
    END;
    IF item_key = ANY(charges) THEN RETURN false; END IF;
    charges := array_append(charges, item_key);

    IF item_type <> 'service' THEN
      IF item ? 'pricing' OR amount = 0 THEN RETURN false; END IF;
      CONTINUE;
    END IF;

    pricing := item->'pricing';
    IF day_count = 0 OR jsonb_typeof(pricing) IS DISTINCT FROM 'object' OR
       NOT (pricing ?& ARRAY['fixedPriceMinor','includedHours','hourlyRateMinor','totalHours','billableHours']) OR
       pricing - ARRAY['fixedPriceMinor','includedHours','hourlyRateMinor','totalHours','billableHours'] <> '{}'::jsonb
    THEN RETURN false; END IF;

    FOREACH field IN ARRAY ARRAY['fixedPriceMinor','includedHours','hourlyRateMinor','totalHours','billableHours'] LOOP
      IF pricing->field = 'null'::jsonb THEN CONTINUE; END IF;
      IF jsonb_typeof(pricing->field) IS DISTINCT FROM 'number' THEN RETURN false; END IF;
      value := (pricing->>field)::numeric;
      IF value <> trunc(value) OR value < 0 OR
         (field IN ('includedHours','totalHours') AND value = 0) OR
         value > (CASE WHEN field IN ('fixedPriceMinor','hourlyRateMinor') THEN 214748364700 ELSE 2147483647 END)
      THEN RETURN false; END IF;
    END LOOP;

    total_hours := (pricing->>'totalHours')::numeric;
    billable_hours := (pricing->>'billableHours')::numeric;
    included_hours := (pricing->>'includedHours')::numeric;
    fixed_price := (pricing->>'fixedPriceMinor')::numeric;
    hourly_rate := (pricing->>'hourlyRateMinor')::numeric;

    IF (included_hours IS NULL AND fixed_price IS NOT NULL) OR
       billable_hours IS DISTINCT FROM
         (CASE WHEN total_hours IS NULL THEN NULL ELSE greatest(0, total_hours - coalesce(included_hours, 0)) END)
    THEN RETURN false; END IF;

    IF amount IS NOT NULL AND (
      total_hours IS NULL OR
      (included_hours IS NOT NULL AND fixed_price IS NULL) OR
      (billable_hours > 0 AND hourly_rate IS NULL) OR
      amount <> coalesce(fixed_price, 0) + billable_hours * coalesce(hourly_rate, 0)
    ) THEN RETURN false; END IF;
  END LOOP;
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.clemora_quotation_total(base_amount integer, items jsonb) RETURNS bigint
LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog AS $$
DECLARE item jsonb; result bigint := base_amount; line_amount bigint;
BEGIN
  IF NOT public.clemora_quotation_items_valid(items) THEN RETURN NULL; END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(items) LOOP
    line_amount := coalesce((item->>'amountMinor')::numeric::bigint, 0);
    result := result + CASE WHEN item->>'direction' = 'add' THEN line_amount ELSE -line_amount END;
  END LOOP;
  RETURN result;
END;
$$;

ALTER TABLE public.quotations
  DROP CONSTRAINT quotations_items_check,
  ADD CONSTRAINT quotations_items_check CHECK (public.clemora_quotation_items_valid(items)),
  DROP CONSTRAINT quotations_base_amount_check,
  ADD CONSTRAINT quotations_base_amount_check CHECK (
    CASE WHEN jsonb_path_exists(items, '$[*] ? (exists(@.type))') THEN
      base_amount_minor = 0 AND (
        (offered_package_id IS NULL AND NOT jsonb_path_exists(items, '$[*] ? (@.type == "package")'))
        OR jsonb_path_exists(items, '$[*] ? (@.type == "package" && @.catalogItemId == $package)',
          jsonb_build_object('package', offered_package_id))
      )
    ELSE
      (offered_package_id IS NULL AND base_amount_minor = 0)
      OR (offered_package_id IS NOT NULL AND base_amount_minor > 0)
    END
  );

CREATE FUNCTION public.enforce_planning_quotation_scope() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  scope_day_ids text[];
  current_package_id uuid;
  included_service_ids text[];
  item jsonb;
  item_day_ids text[];
  assigned_day_ids text[];
  assigned_hours numeric;
BEGIN
  IF NOT jsonb_path_exists(NEW.items, '$[*] ? (exists(@.type))') THEN RETURN NEW; END IF;
  -- The item constraint reports malformed lines before they are used as scope.
  IF NOT public.clemora_quotation_items_valid(NEW.items) THEN RETURN NEW; END IF;

  IF jsonb_typeof(NEW.event_scope->'days') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Planning quotations require an event scope' USING ERRCODE = '23514';
  END IF;

  SELECT coalesce(array_agg(lower(day->>'id')), ARRAY[]::text[]) INTO scope_day_ids
  FROM jsonb_array_elements(NEW.event_scope->'days') AS scope(day);

  IF cardinality(scope_day_ids) <> (SELECT count(DISTINCT id) FROM unnest(scope_day_ids) AS scope(id))
    OR cardinality(scope_day_ids) <> (
      SELECT count(*) FROM public.event_days
      WHERE booking_request_id = NEW.booking_request_id AND status = 'requested'
    )
    OR EXISTS (
      SELECT 1 FROM jsonb_array_elements(NEW.event_scope->'days') AS scope(day)
      WHERE NOT EXISTS (
        SELECT 1 FROM public.event_days AS planned
        WHERE planned.booking_request_id = NEW.booking_request_id
          AND planned.id::text = lower(scope.day->>'id') AND planned.status = 'requested'
          AND planned.venue_id::text IS NOT DISTINCT FROM lower(scope.day->>'venueId')
      ) OR jsonb_typeof(scope.day->'services') IS DISTINCT FROM 'array'
    )
  THEN
    RAISE EXCEPTION 'Quotation scope must match the requested days and venues on its booking' USING ERRCODE = '23514';
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(NEW.event_scope->'days') AS scope(day)
    CROSS JOIN LATERAL jsonb_array_elements(day->'services') AS assignments(service)
    WHERE jsonb_typeof(service->'hours') IS DISTINCT FROM 'number'
      AND jsonb_typeof(service->'hours') IS DISTINCT FROM 'null'
  ) THEN
    RAISE EXCEPTION 'Quotation scope services require numeric or null hours' USING ERRCODE = '23514';
  END IF;

  SELECT package.id, ARRAY(
    SELECT lower(widget->>'serviceId')
    FROM jsonb_path_query(package.canvas, '$[*].widgets[*] ? (@.type == "service" && @.serviceId.type() == "string")') AS widgets(widget)
  ) INTO current_package_id, included_service_ids
  FROM public.booking_requests AS booking
  JOIN public.packages AS package ON package.organizer_id = booking.organizer_id
  WHERE booking.id = NEW.booking_request_id AND (
    (package.package_type = 'custom' AND package.custom_for_booking_request_id = booking.id)
    OR (package.package_type = 'catalog' AND package.id = booking.package_id)
  )
  ORDER BY (package.package_type = 'custom') DESC
  LIMIT 1;
  included_service_ids := coalesce(included_service_ids, ARRAY[]::text[]);

  IF NEW.offered_package_id IS DISTINCT FROM current_package_id THEN
    RAISE EXCEPTION 'Quotation package must match its booking' USING ERRCODE = '23514';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.event_days AS day
    WHERE day.booking_request_id = NEW.booking_request_id
      AND day.status = 'requested' AND day.venue_id IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(NEW.items) AS lines(line)
        WHERE line->>'type' = 'venue' AND lower(line->'eventDayIds'->>0) = day.id::text
      )
  ) OR EXISTS (
    SELECT 1 FROM public.event_services AS planned
    WHERE planned.booking_request_id = NEW.booking_request_id AND planned.event_day_id::text = ANY(scope_day_ids)
      AND planned.service_id IS NOT NULL AND NOT (planned.service_id::text = ANY(included_service_ids))
      AND NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(NEW.items) AS lines(line)
        WHERE line->>'type' = 'service' AND lower(line->>'catalogItemId') = planned.service_id::text
      )
  ) THEN
    RAISE EXCEPTION 'Quotation items must cover the planned venues and standalone services' USING ERRCODE = '23514';
  END IF;

  FOR item IN SELECT element FROM jsonb_array_elements(NEW.items) AS items(element) LOOP
    SELECT coalesce(array_agg(lower(day)), ARRAY[]::text[]) INTO item_day_ids
    FROM jsonb_array_elements_text(item->'eventDayIds') AS days(day);

    IF NOT (scope_day_ids @> item_day_ids) THEN
      RAISE EXCEPTION 'Quotation item days must be in its event scope' USING ERRCODE = '23514';
    END IF;

    IF item->>'type' = 'package' AND NOT (item_day_ids @> scope_day_ids) THEN
      RAISE EXCEPTION 'Quotation package must cover its event scope' USING ERRCODE = '23514';
    ELSIF item->>'type' = 'venue' AND NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(NEW.event_scope->'days') AS scope(day)
      WHERE lower(day->>'id') = item_day_ids[1]
        AND lower(day->>'venueId') = lower(item->>'catalogItemId')
    ) THEN
      RAISE EXCEPTION 'Quotation venue must match its day assignment' USING ERRCODE = '23514';
    ELSIF item->>'type' = 'service' THEN
      IF lower(item->>'catalogItemId') = ANY(included_service_ids) THEN
        RAISE EXCEPTION 'Quotation package inclusions cannot have a separate charge' USING ERRCODE = '23514';
      END IF;

      SELECT coalesce(array_agg(planned.event_day_id::text), ARRAY[]::text[]),
        CASE WHEN bool_and(planned.requested_hours IS NOT NULL AND planned.requested_hours = trunc(planned.requested_hours))
          THEN sum(planned.requested_hours) END
      INTO assigned_day_ids, assigned_hours
      FROM public.event_services AS planned
      WHERE planned.booking_request_id = NEW.booking_request_id
        AND planned.event_day_id::text = ANY(scope_day_ids)
        AND planned.service_id::text = lower(item->>'catalogItemId');

      IF NOT (assigned_day_ids @> item_day_ids AND item_day_ids @> assigned_day_ids)
        OR (item->'amountMinor' <> 'null'::jsonb AND assigned_hours IS DISTINCT FROM (item->'pricing'->>'totalHours')::numeric)
        OR EXISTS (
          SELECT 1 FROM jsonb_array_elements(NEW.event_scope->'days') AS scope(day)
          WHERE 1 <> (
            SELECT count(*) FROM jsonb_array_elements(day->'services') AS assignments(service)
            JOIN public.event_services AS planned
              ON planned.event_day_id::text = lower(day->>'id')
              AND planned.service_id::text = lower(service->>'serviceId')
              AND planned.booking_request_id = NEW.booking_request_id
              AND coalesce(to_jsonb(planned.requested_hours), 'null'::jsonb) = service->'hours'
            WHERE planned.service_id::text = lower(item->>'catalogItemId')
          )
          AND lower(day->>'id') = ANY(item_day_ids)
        )
      THEN
        RAISE EXCEPTION 'Quotation service must match its days and hours' USING ERRCODE = '23514';
      END IF;
    END IF;
  END LOOP;
  RETURN NEW;
END;
$$;

-- Superseding a sent version must never revalidate its preserved days against the current plan.
CREATE TRIGGER quotations_planning_scope
BEFORE INSERT OR UPDATE OF items, event_scope, booking_request_id ON public.quotations
FOR EACH ROW EXECUTE FUNCTION public.enforce_planning_quotation_scope();

REVOKE ALL ON FUNCTION public.clemora_quotation_items_valid(jsonb),
  public.enforce_planning_quotation_scope() FROM PUBLIC;

DO $$
DECLARE client_role text;
BEGIN
  FOR client_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated') LOOP
    EXECUTE format(
      'REVOKE ALL ON FUNCTION public.clemora_quotation_items_valid(jsonb), public.enforce_planning_quotation_scope() FROM %I',
      client_role
    );
  END LOOP;
END;
$$;

COMMIT;
