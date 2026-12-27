import type { BookingQuotation } from "@event-management/contracts/quotations";
import type { ReactNode } from "react";
import { localInput } from "../../lib/utils/event-days/event-day-time";
import { formatClockTime, formatEnPh } from "../../lib/utils/formatting/dates";
import { formatQuotationMoney } from "../../lib/utils/formatting/money";
import { bookingDate } from "../booking-requests/BookingRequestDisplay";

export function QuotationDayRow({
  day,
  timeZone,
  number,
  status,
}: {
  day: BookingQuotation["days"][number];
  timeZone: string;
  number?: number;
  status?: ReactNode;
}) {
  const date = new Date(day.eventDate + "T00:00:00Z");

  const datePart = (options: Intl.DateTimeFormatOptions) =>
    formatEnPh(date, { ...options, timeZone: "UTC" });

  const time = (value: string | null) => {
    if (!value) return "Not set";

    const local = localInput(value, timeZone);
    const date = local.slice(0, 10);
    const clock = formatClockTime(local.slice(11));

    return date === day.eventDate ? clock : `${clock} ${bookingDate(date)}`;
  };

  return (
    <>
      <time className="quotation-day-date" dateTime={day.eventDate}>
        {datePart({ month: "short" })}
        <b>{datePart({ day: "numeric" })}</b>
      </time>
      <span className="quotation-day-copy">
        <span>
          {number !== undefined && `Day ${number} · `}
          {datePart({ weekday: "long" })}
          {status}
        </span>
        <small>
          {day.startsAt || day.endsAt
            ? `${time(day.startsAt)} – ${time(day.endsAt)}`
            : "Time not set"}
          {day.guestCount != null &&
            ` · ${day.guestCount.toLocaleString("en-PH")} guests`}
        </small>
      </span>
      <span className="quotation-day-amount">
        <strong>{formatQuotationMoney(day.totalAmountMinor)}</strong>
        {day.agreedAmountMinor != null &&
          day.agreedAmountMinor !== day.totalAmountMinor && (
            <small>Agreed {formatQuotationMoney(day.agreedAmountMinor)}</small>
          )}
      </span>
    </>
  );
}
