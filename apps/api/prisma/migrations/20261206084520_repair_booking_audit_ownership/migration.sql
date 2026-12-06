BEGIN;

-- The booking is authoritative for audit events written by the legacy pool.
UPDATE "audit_events" AS audit
SET "organizer_id" = booking."organizer_id"
FROM "booking_requests" AS booking
WHERE audit."entity_type" = 'booking_request'
  AND audit."entity_id" = booking."id"
  AND audit."action" IN (
    'booking.addon_changed',
    'booking.catalog_package_attached',
    'booking.custom_package_created',
    'booking.custom_package_updated'
  )
  AND audit."organizer_id" IS DISTINCT FROM booking."organizer_id";

UPDATE "audit_events" AS audit
SET "organizer_id" = booking."organizer_id"
FROM "quotations" AS quotation
JOIN "booking_requests" AS booking ON booking."id" = quotation."booking_request_id"
WHERE audit."entity_type" = 'quotation'
  AND audit."entity_id" = quotation."id"
  AND audit."action" = 'quotation.sent'
  AND audit."organizer_id" IS DISTINCT FROM booking."organizer_id";

COMMIT;
