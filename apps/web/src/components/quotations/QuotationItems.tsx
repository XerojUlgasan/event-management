import type { QuotationItem } from "@event-management/contracts/quotations";
import { formatPesosFromMinor } from "../../lib/utils/formatting/money";
import "../../styles/quotations/quotations.css";

const labels: Record<QuotationItem["type"], string> = {
  package: "Package",
  venue: "Venue",
  service: "Service",
  fee: "Fee",
  discount: "Discount",
};

export function QuotationItems({ items }: { items: readonly QuotationItem[] }) {
  if (!items.length) return <p>No line items were saved for this version.</p>;

  return (
    <div className="quotation-breakdown">
      <ul className="quotation-summary-lines" aria-label="Quoted items">
        {[...items].sort((a, b) => a.sortOrder - b.sortOrder).map((item) => (
          <li className="quotation-summary-line" key={item.id}>
            <div>
              <strong>{item.name}</strong>
              <span className="quotation-item-note">
                {labels[item.type]}
                {item.totalHours !== null && ` · ${item.totalHours} hours`}
              </span>
              {item.description && (
                <p className="quotation-item-note">{item.description}</p>
              )}
            </div>
            <strong>
              {formatPesosFromMinor(
                item.type === "discount" ? -item.amountMinor : item.amountMinor,
              )}
            </strong>
          </li>
        ))}
      </ul>
    </div>
  );
}
