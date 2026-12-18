import type { InquiryCatalogPreview } from "@event-management/contracts/inquiry-desk";
import type { QuotationItem } from "@event-management/contracts/quotations";
import { formatPesosFromMinor } from "../../lib/utils/formatting/money";
import { InquiryCatalogThumbnail } from "../booking-requests/InquiryCatalogThumbnail";
import "../../styles/quotations/quotations.css";

const labels: Record<QuotationItem["type"], string> = {
  package: "Package",
  venue: "Venue",
  service: "Service",
  fee: "Fee",
  discount: "Discount",
};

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
        {[...items]
          .sort((a, b) => a.sortOrder - b.sortOrder)
          .map((item) => (
            <li className="quotation-summary-line" key={item.id}>
              <div className="quotation-summary-identity">
                {catalog && item.type === "package" && (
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
                  <span className="quotation-item-note">
                    {labels[item.type]}
                    {item.totalHours !== null && ` · ${item.totalHours} hours`}
                  </span>
                  {item.description && (
                    <p className="quotation-item-note">{item.description}</p>
                  )}
                </div>
              </div>
              <strong>
                {formatPesosFromMinor(
                  item.type === "discount"
                    ? -item.amountMinor
                    : item.amountMinor,
                )}
              </strong>
            </li>
          ))}
      </ul>
    </div>
  );
}
