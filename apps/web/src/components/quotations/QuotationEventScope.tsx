import { calendarDateInTimeZone } from "@event-management/contracts/calendar-date";
import type { EventScope } from "@event-management/contracts/inquiry-confirmation";
import { bookingDate } from "../booking-requests/BookingRequestDisplay";
import { formatClockTime, formatEnPh } from "../../lib/utils/formatting/dates";

function eventTime(value: string | null, zone: string | null) {
  if (!value) return null;

  if (!value.includes("T")) return formatClockTime(value);

  return formatEnPh(new Date(value), {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone: zone ?? "UTC",
  });
}

function timeRange(
  startTime: string | null,
  endTime: string | null,
  zone: string | null,
  date?: string,
  savedEndDate?: string,
) {
  const start = eventTime(startTime, zone);
  let end = eventTime(endTime, zone);

  if (date && endTime && (savedEndDate || endTime.includes("T"))) {
    const endDate =
      savedEndDate ?? calendarDateInTimeZone(new Date(endTime), zone ?? "UTC");

    if (endDate !== date) end = `${end} (${bookingDate(endDate)})`;
  }

  const time =
    start && end
      ? `${start} – ${end}`
      : start
        ? `Starts ${start}`
        : end
          ? `Ends ${end}`
          : null;

  return time ? [time, zone].filter(Boolean).join(" · ") : null;
}

export function QuotationEventScope({ scope }: { scope: EventScope }) {
  const schedule = scope.dayTimes?.length
    ? scope.dayTimes.map((day) => [
        bookingDate(day.date),
        timeRange(
          day.startTime,
          day.endTime,
          scope.timeZone,
          day.date,
          day.endDate,
        ) ?? "Time not provided",
      ])
    : [
        [
          "Date",
          scope.dates.map(bookingDate).join(", ") || "Date not provided",
        ],
        ["Time", timeRange(scope.startTime, scope.endTime, scope.timeZone)],
      ];

  const rows = [
    ["Event", scope.eventType],
    ...schedule,
    ["Guests", scope.guestCount?.toLocaleString()],
    ["Venue", scope.venue],
    ["Package", scope.packageName],
    [
      "Agreed package",
      scope.agreedPackageName !== scope.packageName
        ? scope.agreedPackageName
        : null,
    ],
    ["Budget", scope.budget],
    ["Requested services", scope.requestedServices],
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
