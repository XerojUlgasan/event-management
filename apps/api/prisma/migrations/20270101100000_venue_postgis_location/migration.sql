BEGIN;

-- Reuse the installed PostGIS schema when the database already has it enabled.
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS postgis WITH SCHEMA extensions;
SELECT pg_catalog.set_config(
  'search_path',
  pg_catalog.format('pg_catalog, %I', n.nspname),
  true
)
FROM pg_catalog.pg_extension e
JOIN pg_catalog.pg_namespace n ON n.oid = e.extnamespace
WHERE e.extname = 'postgis';

CREATE FUNCTION public.venue_point(longitude double precision, latitude double precision)
RETURNS geography
LANGUAGE sql
IMMUTABLE STRICT
RETURN ST_SetSRID(ST_MakePoint(longitude, latitude), 4326)::geography;

CREATE FUNCTION public.venue_pin_coordinates(location_point geography)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE STRICT
RETURN jsonb_build_object(
  'latitude', ST_Y(location_point::geometry),
  'longitude', ST_X(location_point::geometry)
);

-- A type rewrite preserves existing pins without updating immutable version rows.
ALTER TABLE public.venue_versions
  DROP CONSTRAINT venue_versions_location_pin_check,
  ALTER COLUMN longitude TYPE geography(Point, 4326)
    USING public.venue_point(longitude, latitude);

ALTER TABLE public.venue_versions RENAME COLUMN longitude TO location_point;

ALTER TABLE public.venue_versions
  DROP COLUMN latitude,
  ADD CONSTRAINT venue_versions_location_pin_check CHECK (
    location_point IS NULL OR (
      location IS NOT NULL AND location ~ '[^[:space:]]'
      AND NOT ST_IsEmpty(location_point::geometry)
    )
  );

COMMIT;
