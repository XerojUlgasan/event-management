import type { EventScope } from "@event-management/contracts/inquiry-confirmation";
import { bookingDate } from "../booking-requests/BookingRequestDisplay";
import { formatEnPh } from "../../lib/utils/formatting/dates";

function eventTime(value: string | null, zone: string | null) {
  if (!value || !value.includes("T")) return value;

  return formatEnPh(new Date(value), {
    hour: "numeric",
    minute: "2-digit",
    timeZone: zone ?? "UTC",
  });
}

export function QuotationEventScope({ scope }: { scope: EventScope }) {
  const time = [
    eventTime(scope.startTime, scope.timeZone),
    eventTime(scope.endTime, scope.timeZone),
  ]
    .filter(Boolean)
    .join(" – ");
  const rows = [
    ["Event", scope.eventType],
    ["Date", scope.dates.map(bookingDate).join(", ") || "Date not provided"],
    ["Time", time ? [time, scope.timeZone].filter(Boolean).join(" · ") : null],
    ["Guests", scope.guestCount?.toLocaleString()],
    ["Venue", scope.venue],
    ["Package", scope.packageName],
    [
      "Agreed package",
      scope.agreedPackageName !== scope.packageName
        ? scope.agreedPackageName
        : null,
    ],
    ["Agreed services", scope.agreedServices],
    ["Included services", scope.services.join(", ")],
    ["Setup window", scope.setupWindow],
    ["Commitments", scope.commitments],
    ["Quote terms", scope.terms],
  ];

  return (
    <dl className="quotation-event-scope">
      {rows
        .filter(([, value]) => value)
        .map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
    </dl>
  );
}
