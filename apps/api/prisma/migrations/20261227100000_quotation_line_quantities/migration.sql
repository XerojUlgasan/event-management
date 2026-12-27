BEGIN;

ALTER TABLE public.event_days_quotations_items
  ADD COLUMN part text,
  ADD COLUMN addon_id uuid,
  ADD COLUMN quantity numeric(12,4) NOT NULL DEFAULT 1,
  ADD COLUMN unit_price_minor bigint;

-- Preserve line amounts and snapshots while supplying metadata for old quotes.
-- The ALTER TABLE lock is held until the history guard is restored.
ALTER TABLE public.event_days_quotations_items DISABLE TRIGGER event_days_quotations_items_history;
UPDATE public.event_days_quotations_items
SET part = CASE WHEN item_type IN ('fee', 'discount') THEN NULL ELSE 'base' END,
    unit_price_minor = fixed_price_minor;
ALTER TABLE public.event_days_quotations_items ENABLE TRIGGER event_days_quotations_items_history;

ALTER TABLE public.event_days_quotations_items
  ADD CONSTRAINT quotation_item_quantity_check CHECK (
    quantity > 0 AND quantity < 100000000
  ),
  ADD CONSTRAINT quotation_item_unit_price_check CHECK (
    unit_price_minor >= 0
  ),
  ADD CONSTRAINT quotation_item_part_check CHECK (
    CASE item_type
      WHEN 'package' THEN part IS NOT NULL AND part IN ('base', 'guests', 'hours', 'item')
      WHEN 'venue' THEN part IS NOT NULL AND part IN ('base', 'overtime')
      WHEN 'service' THEN part IS NOT NULL AND part IN ('base', 'guests', 'hours')
      ELSE part IS NULL
    END
    AND ((addon_id IS NOT NULL) = (item_type = 'package' AND part IN ('hours', 'item')))
  ),
  ADD CONSTRAINT quotation_item_extra_amount_check CHECK (
    part IS NULL OR part = 'base' OR (
      quantity = trunc(quantity)
      AND unit_price_minor IS NOT NULL
      AND fixed_price_minor = quantity * unit_price_minor
    )
  );

COMMIT;
