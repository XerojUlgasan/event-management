-- Existing text-only addresses remain unverified. A confirmed pin belongs to
-- the same immutable version as its address, never to the venue identity.
ALTER TABLE public.venue_versions
  ADD COLUMN latitude double precision,
  ADD COLUMN longitude double precision,
  ADD CONSTRAINT venue_versions_location_pin_check CHECK (
    (latitude IS NULL AND longitude IS NULL) OR
    (latitude IS NOT NULL AND longitude IS NOT NULL
     AND latitude BETWEEN -90 AND 90
     AND longitude BETWEEN -180 AND 180
     AND location IS NOT NULL AND location ~ '[^[:space:]]')
  );
