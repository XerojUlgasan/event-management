BEGIN;

ALTER TYPE public.notification_type ADD VALUE 'day_change_decided';

COMMIT;
