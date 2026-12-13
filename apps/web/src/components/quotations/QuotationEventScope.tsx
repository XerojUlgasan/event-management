import type { EventScope } from "@event-management/contracts/inquiry-confirmation";
import { bookingDate } from "../booking-requests/BookingRequestDisplay";
import { formatEnPh } from "../../lib/utils/formatting/dates";

function eventTime(value: string | null, zone: string) {
  if (!value) return null;

  return formatEnPh(new Date(value), {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone: zone,
  });
}

function timeRange(
  startTime: string | null,
  endTime: string | null,
  zone: string,
  date: string,
  endDate: string | null,
) {
  const start = eventTime(startTime, zone);
  let end = eventTime(endTime, zone);

  if (end && endDate && endDate !== date)
    end = `${end} (${bookingDate(endDate)})`;

  const time =
    start && end
      ? `${start} – ${end}`
      : start
        ? `Starts ${start}`
        : end
          ? `Ends ${end}`
          : null;

  return time ? `${time} · ${zone}` : "Time not provided";
}

export function QuotationEventScope({ scope }: { scope: EventScope }) {
  const rows = [
    ["Guests", scope.guestCount?.toLocaleString()],
    ["Package", scope.packageName],
    [
      "Agreed package",
      scope.agreedPackageName !== scope.packageName
        ? scope.agreedPackageName
        : null,
    ],
    ["Budget", scope.budget],
    ["Included services", scope.services.join(", ")],
    ["Commitments", scope.commitments],
    ["Quote terms", scope.terms],
  ];

  return (
    <dl className="quotation-event-scope">
      <div>
        <dt>Event</dt>
        <dd>{scope.eventType}</dd>
      </div>
      {scope.days.length === 0 && (
        <div>
          <dt>Event dates</dt>
          <dd>Open</dd>
        </div>
      )}
      {scope.days.map((day) => (
        <div key={day.id}>
          <dt>{bookingDate(day.date)}</dt>
          <dd className="quotation-event-day">
            <span>
              {timeRange(
                day.startsAt,
                day.endsAt,
                scope.timeZone,
                day.date,
                day.endDate,
              )}
            </span>
            {(day.venueName || day.venueDetails) && (
              <span>
                {[day.venueName, day.venueDetails].filter(Boolean).join(" · ")}
              </span>
            )}
            {day.setup && <span>Setup: {day.setup}</span>}
            {day.services.length > 0 && (
              <span>
                Services:{" "}
                {day.services
                  .map(({ name, hours }) =>
                    hours === null ? name : `${name} (${hours} h)`,
                  )
                  .join(", ")}
              </span>
            )}
          </dd>
        </div>
      ))}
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
