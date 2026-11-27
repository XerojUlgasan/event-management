BEGIN;

SET LOCAL lock_timeout = '5s';

-- Keep the existing case-insensitive rule within each organizer and legacy.
DROP INDEX public.packages_name_lower_key;
CREATE UNIQUE INDEX packages_name_lower_key ON public.packages (organizer_id, lower(name))
  NULLS NOT DISTINCT WHERE package_type = 'catalog';

DROP INDEX public.services_name_lower_key;
CREATE UNIQUE INDEX services_name_lower_key ON public.services (organizer_id, lower(name))
  NULLS NOT DISTINCT;

COMMIT;
