-- Run after backfill, before switch-on, as an authorized database operator.
-- Results contain category, count, and record IDs only. Pending payments include
-- expired local deadlines because provider finality may still be unknown.
WITH points AS (
  SELECT organizer_id, venue_id, occupied_start AS instant, 1 AS delta
  FROM public.venue_reservations WHERE state IN ('held', 'secured')
  UNION ALL
  SELECT organizer_id, venue_id, occupied_end, -1
  FROM public.venue_reservations WHERE state IN ('held', 'secured')
), grouped AS (
  SELECT organizer_id, venue_id, instant, sum(delta) AS delta
  FROM points GROUP BY organizer_id, venue_id, instant
), occupancy AS (
  SELECT organizer_id, venue_id,
    sum(delta) OVER (PARTITION BY organizer_id, venue_id ORDER BY instant) AS simultaneous
  FROM grouped
), attention AS (
  SELECT 'paid_days_missing_times' AS category, d.id
  FROM public.event_days d
  WHERE d.status IN ('requested', 'scheduled')
    AND (d.starts_at IS NULL OR d.ends_at IS NULL)
    AND EXISTS (SELECT FROM public.booking_payments p
      WHERE p.booking_request_id = d.booking_request_id AND p.status = 'paid')
  UNION ALL
  SELECT 'pending_checkout_sessions', p.id
  FROM public.booking_payments p WHERE p.status = 'pending'
  UNION ALL
  SELECT 'venues_without_limit', v.id FROM public.venues v
  WHERE v.max_simultaneous_events IS NULL
  UNION ALL
  SELECT 'venues_over_limit', v.id
  FROM public.venues v
  WHERE v.max_simultaneous_events IS NOT NULL AND EXISTS (
    SELECT FROM occupancy o WHERE o.organizer_id = v.organizer_id
      AND o.venue_id = v.id AND o.simultaneous > v.max_simultaneous_events
  )
), categories(category) AS (VALUES ('paid_days_missing_times'), ('pending_checkout_sessions'),
  ('venues_without_limit'), ('venues_over_limit'))
SELECT c.category, count(a.id) AS count,
  COALESCE(array_agg(a.id ORDER BY a.id) FILTER (WHERE a.id IS NOT NULL), ARRAY[]::uuid[]) AS ids
FROM categories c LEFT JOIN attention a USING (category)
GROUP BY c.category ORDER BY c.category;
