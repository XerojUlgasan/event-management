BEGIN;

ALTER TYPE public.quotation_status ADD VALUE 'expired';

COMMIT;
