import { useId, useState, type ReactNode } from "react";
import { Badge, Button, Icon } from "@event-management/ui";
import type { QuotationItem } from "@event-management/contracts/quotations";
import { quotationSubtotal } from "../../lib/data/quotations/quote-arrangements";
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

  const subtotal = quotationSubtotal(items);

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
          <span className="quote-day-price">
            {items.length > 0 && subtotal && (
              <strong className="quote-day-amount">{subtotal}</strong>
            )}
            {(incomplete || !subtotal) && (
              <Badge className="quote-day-status" tone="warning">
                Incomplete
              </Badge>
            )}
          </span>
        </Button>
      </h3>
      <div className="quote-day-details" id={detailsId} hidden={!visible}>
        {children}
      </div>
    </section>
  );
}
