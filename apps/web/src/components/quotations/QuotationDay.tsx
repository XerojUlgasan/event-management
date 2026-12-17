import { useId, useState, type ReactNode } from "react";
import { Badge, Button, Icon } from "@event-management/ui";
import type { QuotationItem } from "@event-management/contracts/quotations";
import { quotationItemAmount } from "../../lib/data/quotations/quote-arrangements";
import {
  formatPesosFromMinor,
  formatSignedPesosFromMinor,
} from "../../lib/utils/formatting/money";
import "../../styles/quotations/quotations.css";

export function QuotationDay({
  label,
  time,
  items,
  incomplete,
  expanded,
  onToggle,
  children,
}: {
  label: string;
  time: string;
  items: readonly Pick<QuotationItem, "amountMinor" | "direction" | "addon">[];
  incomplete?: boolean;
  expanded?: boolean;
  onToggle?: () => void;
  children: ReactNode;
}) {
  const detailsId = useId();
  const [open, setOpen] = useState(false);
  const visible = expanded ?? open;

  const unpriced = items.some(
    (item) => item.amountMinor === null || item.addon?.requiresRemoval,
  );

  const subtotal = items.reduce(
    (sum, item) => sum + quotationItemAmount(item),
    0,
  );

  return (
    <section className="quote-day">
      <h3>
        <Button
          variant="plain"
          className="quote-day-toggle"
          aria-expanded={visible}
          aria-controls={detailsId}
          onClick={onToggle ?? (() => setOpen((value) => !value))}
        >
          <Icon name="chevron" size={16} />
          <span>
            <strong>{label}</strong>
            <small>{time}</small>
          </span>
          {items.length > 0 && !unpriced && (
            <strong className="quote-day-amount">
              {subtotal < 0
                ? formatSignedPesosFromMinor(subtotal)
                : formatPesosFromMinor(subtotal)}
            </strong>
          )}
          {(incomplete || unpriced) && (
            <Badge className="quote-day-status" tone="warning">
              Incomplete
            </Badge>
          )}
        </Button>
      </h3>
      <div className="quote-day-details" id={detailsId} hidden={!visible}>
        {children}
      </div>
    </section>
  );
}
