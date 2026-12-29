import type { InquiryCatalogPreview } from "@event-management/contracts/inquiry-desk";
import type { QuotationItem } from "@event-management/contracts/quotations";
import { Icon } from "@event-management/ui";
import { catalogPlaceholderIcons } from "../../lib/utils/formatting/catalog-icons";
import {
  formatPesosFromMinor,
  formatSignedPesosFromMinor,
} from "../../lib/utils/formatting/money";
import { InquiryCatalogThumbnail } from "../booking-requests/InquiryCatalogThumbnail";
import "../../styles/quotations/quotations.css";

import { groupedQuotationLines, quotationLineRate } from "./quotation-lines";

const itemIcons = {
  ...catalogPlaceholderIcons,
  fee: "clipboard",
  discount: "minus",
} as const;

function itemIcon(item: QuotationItem) {
  if (item.part === "guests") return "users";

  if (item.part === "hours" || item.part === "overtime") return "clock";

  if (item.part === "item") return "plus";

  return itemIcons[item.type];
}

export function QuotationItems({
  items,
  catalog,
}: {
  items: readonly QuotationItem[];
  catalog?: {
    organizerId: string;
    inquiryId: string;
    eventDayId: string;
    preview?: InquiryCatalogPreview;
  };
}) {
  if (!items.length) return <p>No line items were saved for this version.</p>;

  return (
    <div
      className={
        catalog
          ? "quotation-breakdown quotation-breakdown-with-photos"
          : "quotation-breakdown"
      }
    >
      <ul className="quotation-summary-lines" aria-label="Quoted items">
        {groupedQuotationLines(
          [...items].sort((a, b) => a.sortOrder - b.sortOrder),
        ).map(({ item, indented }) => (
          <li
            className={
              indented
                ? "quotation-summary-line quotation-summary-extra"
                : "quotation-summary-line"
            }
            data-item-type={item.type}
            key={item.id}
          >
            <div className="quotation-summary-identity">
              {!catalog && <Icon name={itemIcon(item)} size={15} />}
              {catalog && !indented && item.type === "package" && (
                <InquiryCatalogThumbnail
                  organizerId={catalog.organizerId}
                  inquiryId={catalog.inquiryId}
                  eventDayId={catalog.eventDayId}
                  id={item.packageId}
                  kind="package"
                  name={item.name}
                />
              )}
              {catalog &&
                !indented &&
                (item.type === "venue" || item.type === "service") && (
                  <InquiryCatalogThumbnail
                    organizerId={catalog.organizerId}
                    inquiryId={catalog.inquiryId}
                    id={item.venueId ?? item.serviceId}
                    kind={item.type}
                    name={item.name}
                    item={catalog.preview?.services.find(
                      ({ id }) => id === item.serviceId,
                    )}
                  />
                )}
              <div>
                <strong>{item.name}</strong>
                {(quotationLineRate(item) || item.totalHours) && (
                  <span className="quotation-item-note">
                    {quotationLineRate(item) ?? `${item.totalHours} hours`}
                  </span>
                )}
                {catalog && item.description && (
                  <p className="quotation-item-note">{item.description}</p>
                )}
              </div>
            </div>
            <strong>
              {item.type === "discount"
                ? formatSignedPesosFromMinor(-item.amountMinor)
                : formatPesosFromMinor(item.amountMinor)}
            </strong>
          </li>
        ))}
      </ul>
    </div>
  );
}
