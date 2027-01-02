import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ActionLink, Badge, Button, Icon } from "@event-management/ui";
import { quotationHasExpired } from "@event-management/contracts/quotations";
import type {
  OrganizerQuotation as Version,
  OrganizerQuotationDetail as Detail,
} from "../../../../lib/data/booking-requests/organizer-operations";
import {
  organizerBookingHref,
  organizerConversationHref,
} from "../../../../lib/navigation/salikha-routes";
import {
  formatEnPh,
  formatEnPhDate,
} from "../../../../lib/utils/formatting/dates";
import {
  formatPesosFromMinor as money,
  formatSignedPesosFromMinor,
} from "../../../../lib/utils/formatting/money";
import { bookingDate } from "../../../booking-requests/BookingRequestDisplay";
import { QuotationItems } from "../../../quotations/QuotationItems";
import { EventDateTile } from "./EventDateTile";

const zone = "Asia/Manila";

const date = (value: string) => formatEnPhDate(new Date(value), zone);

const sentDate = (value: string) =>
  formatEnPh(new Date(value), {
    month: "short",
    day: "2-digit",
    year: "numeric",
    timeZone: zone,
  });

const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;

const expiryUnits = [
  ["year", 365 * day],
  ["month", 30 * day],
  ["week", 7 * day],
  ["day", day],
  ["hour", hour],
  ["minute", minute],
] as const;

const relativeTime = new Intl.RelativeTimeFormat("en-PH");

function Expiry({ value }: { value: string }) {
  const [now, setNow] = useState(Date.now);
  const remaining = Date.parse(value) - now;
  const duration = Math.abs(remaining);

  const index = expiryUnits.findIndex(([, size]) => duration >= size);

  const [unit, size] = expiryUnits[index] ?? ["second", 1000];

  const count = Math.trunc(remaining / size);

  useEffect(() => {
    // A month can start before the next whole week, and a year before the next month.
    const nextUnit = expiryUnits[index - 1]?.[1] ?? Infinity;
    const delay =
      remaining > 0
        ? (duration % size) + 1
        : Math.min(size - (duration % size), nextUnit - duration);

    const timer = setTimeout(() => setNow(Date.now()), Math.min(delay, hour));

    return () => clearTimeout(timer);
  }, [duration, index, remaining, size]);

  return (
    <time dateTime={value} aria-live="off">
      {count === 0 ? "now" : relativeTime.format(count, unit)}
    </time>
  );
}

const title = (quote: Pick<Version, "eventType">) =>
  quote.eventType || "Event inquiry";

const customer = (quote: Pick<Version, "contactName">) =>
  quote.contactName || "Customer name unavailable";

const labels = {
  sent: "Sent",
  superseded: "Superseded",
  outdated: "Outdated",
  expired: "Expired",
};

const tones = {
  sent: "success",
  superseded: "neutral",
  outdated: "warning",
  expired: "warning",
} as const;

function Status({ status }: { status: keyof typeof labels }) {
  return (
    <Badge className={`chip ${status}`} tone={tones[status]}>
      {(status === "outdated" || status === "expired") && (
        <svg
          aria-hidden="true"
          width="13"
          height="13"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
        >
          <circle cx="12" cy="12" r="9" />
          <path d="M12 8v5m0 3v.1" />
        </svg>
      )}
      {labels[status]}
    </Badge>
  );
}

function HistoryIcon({ size = 15 }: { size?: number }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M3 4v6h6M4 9a9 9 0 1 1-.3 6M12 7v5l3 2" />
    </svg>
  );
}

function VersionButton({
  quote,
  latest,
  selected,
  controls,
  onSelect,
}: {
  quote: Version;
  latest?: boolean;
  selected: boolean;
  controls: string;
  onSelect: () => void;
}) {
  const days = `${quote.dayCount} ${quote.dayCount === 1 ? "day" : "days"}`;
  const action = latest ? "View latest version" : `Version ${quote.version}`;
  const amount = money(quote.amountMinor);
  const [now, setNow] = useState(Date.now);
  const cutoff = quote.displayExpiresAt
    ? Date.parse(quote.displayExpiresAt)
    : null;
  const status =
    cutoff !== null && cutoff <= Math.max(now, Date.now())
      ? "expired"
      : quote.status;

  useEffect(() => {
    if (cutoff === null) return;

    const delay = cutoff - Date.now();

    // The cutoff can pass between render and effect setup.
    if (delay <= 0) {
      if (now < cutoff) setNow(Date.now());

      return;
    }

    const timer = setTimeout(() => setNow(Date.now()), Math.min(delay, day));

    return () => clearTimeout(timer);
  }, [cutoff, now]);

  return (
    <Button
      variant="plain"
      className={`pick ${latest ? "item" : "prior"}`}
      aria-label={`${action} for ${title(quote)}, ${customer(quote)}, ${days}, starts ${bookingDate(quote.eventDate)}, ${labels[status]}, ${amount}`}
      aria-controls={controls}
      aria-pressed={selected}
      onClick={onSelect}
    >
      {latest ? (
        <>
          <span className="who">
            <EventDateTile value={quote.eventDate} />
            <span className="subject">
              <b>{title(quote)}</b>
              <span>{customer(quote)}</span>
              <small className="subline">
                <span className="day-count">{days}</span> ·{" "}
                {quote.sentAt
                  ? `Sent ${sentDate(quote.sentAt)}`
                  : "Sent date unavailable"}
              </small>
            </span>
            <Status status={status} />
          </span>
          <span className="between line2">
            <strong className="money">{amount}</strong>
            <span className="see">
              {action} <Icon name="chevron" size={13} />
            </span>
          </span>
        </>
      ) : (
        <>
          <span className="version">
            <b>{action}</b>
            <small>{quote.sentAt && sentDate(quote.sentAt)}</small>
          </span>
          <Status status={status} />
          <span className="amt">{amount}</span>
          <Icon name="chevron" size={14} className="arrow" />
        </>
      )}
    </Button>
  );
}

export function QuotationBrowser({
  quotations,
  children,
}: {
  quotations: Version[];
  children: (id: string, replacedBy?: number) => ReactNode;
}) {
  const [selected, setSelected] = useState(quotations[0]);
  const receiptId = useId();
  const receipt = useRef<HTMLElement>(null);
  // The API pages whole bookings, with the newest version first in each group.
  const groups = new Map<string, Version[]>();

  for (const quote of quotations) {
    const history = groups.get(quote.inquiryId);

    if (history) history.push(quote);
    else groups.set(quote.inquiryId, [quote]);
  }

  const bookings = [...groups.values()];

  const index = bookings.findIndex(([q]) => q.inquiryId === selected.inquiryId);

  const versions = bookings[index];

  const newer = versions[versions.findIndex((q) => q.id === selected.id) - 1];

  function select(quote: Version) {
    setSelected(quote);
    window.requestAnimationFrame(() => {
      const panel = receipt.current;

      if (panel && window.getComputedStyle(panel).position === "static")
        panel.scrollIntoView({ block: "start" });
    });
  }

  function choice(quote: Version, latest = false) {
    return (
      <VersionButton
        key={quote.id}
        quote={quote}
        latest={latest}
        selected={selected.id === quote.id}
        controls={receiptId}
        onSelect={() => select(quote)}
      />
    );
  }

  return (
    <div className="master">
      <section className="list" aria-label="Bookings and earlier versions">
        {bookings.map(([latest, ...history]) => (
          <article
            className="event"
            aria-label={title(latest)}
            key={latest.inquiryId}
          >
            {choice(latest, true)}
            {history.length > 0 && (
              <details open>
                <summary className="history-title">
                  <HistoryIcon /> Earlier versions
                  {latest.inquiryId === selected.inquiryId &&
                    selected.id !== latest.id && (
                      <span className="folded">
                        · Version {selected.version}
                      </span>
                    )}
                  <Icon name="chevron" className="caret" size={14} />
                </summary>
                {history.map((q) => choice(q))}
              </details>
            )}
          </article>
        ))}
      </section>
      <aside
        key={selected.id}
        className="receipt"
        id={receiptId}
        ref={receipt}
        aria-label="Quotation details"
        aria-live="polite"
        aria-atomic="true"
        style={{ "--receipt-row": index + 2 } as React.CSSProperties}
      >
        {children(selected.id, newer?.version)}
      </aside>
    </div>
  );
}

function PaymentSummary({
  quote,
  expired,
}: {
  quote: Detail;
  expired: boolean;
}) {
  const { payment, downPaymentMinor } = quote;
  const { paidMinor, appliedCreditMinor, dueMinor, balanceMinor } = payment;
  const paid = paidMinor + appliedCreditMinor;
  const old = quote.status !== "sent" || expired;
  // Preserve the quoted deposit even when this version cannot collect it.
  const projected = old && payment.required && !paid;
  const showDue = !old && dueMinor > 0;
  const unpaid = Math.max(0, quote.amountMinor - paid);
  const balanceLabel = projected
    ? "After down payment"
    : old
      ? "Balance at the time"
      : showDue
        ? "Total still unpaid"
        : "Remaining balance";

  return (
    <div className="payblock">
      {paid > 0 && (
        <div className="between paid">
          <span className="paid-label">
            <Icon name="check" size={15} />
            {paid <= (downPaymentMinor ?? 0)
              ? "Down payment received"
              : "Payments received"}
          </span>
          <b>{formatSignedPesosFromMinor(-paid)}</b>
        </div>
      )}
      {appliedCreditMinor > 0 && (
        <div className="credit">
          <div className="between">
            <span>Prior payment applied</span>
            <b>{money(appliedCreditMinor)}</b>
          </div>
          {paidMinor > 0 && (
            <div className="between">
              <span>Paid on this version</span>
              <b>{money(paidMinor)}</b>
            </div>
          )}
        </div>
      )}
      {downPaymentMinor === null ? (
        <div className="between terms">
          <span>Down payment</span>
          <b>None required</b>
        </div>
      ) : (
        (projected || !payment.required) && (
          <div className="between terms">
            <span>Quoted down payment</span>
            <b>{money(downPaymentMinor)}</b>
          </div>
        )
      )}
      {showDue && (
        <div className="between unpaid">
          <span>Down payment due</span>
          <b>{money(dueMinor)}</b>
        </div>
      )}
      <div className="balance between">
        <span>{balanceLabel}</span>
        <b>{money(projected ? balanceMinor : unpaid)}</b>
      </div>
      {showDue && (
        <div className="between after">
          <span>After down payment</span>
          <b>{money(balanceMinor)}</b>
        </div>
      )}
      {payment.excessMinor > 0 && (
        <div className="between unpaid">
          <span>Overpayment for review</span>
          <b>{money(payment.excessMinor)}</b>
        </div>
      )}
    </div>
  );
}

export function QuotationReceipt({
  quote,
  workspaceHref,
  replacedBy,
}: {
  quote: Detail;
  workspaceHref: string;
  replacedBy?: number;
}) {
  const [now, setNow] = useState(Date.now);
  const old = quote.status !== "sent";
  const expiresAt = quote.expiresAt ? Date.parse(quote.expiresAt) : null;
  const expired = quotationHasExpired(quote, Math.max(now, Date.now()));

  useEffect(() => {
    if (old || expiresAt === null) return;

    const delay = expiresAt - Date.now();

    if (delay <= 0) return;

    const timer = setTimeout(() => setNow(Date.now()), Math.min(delay, day));

    return () => clearTimeout(timer);
  }, [expiresAt, now, old]);

  const revision = quote.expiredAt
    ? `Booking plan changed on ${date(quote.expiredAt)}.`
    : quote.supersededAt
      ? `${replacedBy ? "Replaced by version " + replacedBy : "Superseded"} on ${date(quote.supersededAt)}.`
      : expired && quote.expiresAt
        ? `Expired on ${date(quote.expiresAt)}.`
        : null;

  return (
    <>
      <div className="receipt-top">
        <div className="receipt-version">
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M5 3h14v18l-3.5-2-3.5 2-3.5-2L5 21V3Zm4 5h6m-6 4h6m-6 4h2" />
          </svg>{" "}
          Version {quote.version}
        </div>
        <Status status={expired ? "expired" : quote.status} />
      </div>
      <div className="receipt-body">
        <h2>{title(quote)}</h2>
        <p className="client">{customer(quote)}</p>
        <dl>
          <div className="between">
            <dt>Sent</dt>
            <dd>
              {quote.sentAt ? sentDate(quote.sentAt) : "Date unavailable"}
            </dd>
          </div>
          <div className="between">
            <dt>{old ? "Original expiry" : "Expiry"}</dt>
            <dd className="date-limit">
              {quote.expiresAt ? (
                <Expiry value={quote.expiresAt} />
              ) : (
                "No expiry"
              )}
            </dd>
          </div>
        </dl>
        <div className="days" aria-label="Quoted event days">
          {quote.days.map((day, index) => (
            <details key={day.id} open>
              <summary>
                <Icon name="chevron" className="caret" size={13} />
                <span className="day-label">Day {index + 1}</span>
                <span className="day-date">{bookingDate(day.eventDate)}</span>
                <span className="amount">{money(day.totalAmountMinor)}</span>
              </summary>
              <div className="day-lines">
                <QuotationItems items={day.items} />
              </div>
            </details>
          ))}
        </div>
      </div>
      <div className="perforation" />
      <div className={`foot${old ? " stale" : ""}`}>
        <div className="between total">
          <span>Quote total</span>
          <b>{money(quote.amountMinor)}</b>
        </div>
        <PaymentSummary quote={quote} expired={expired} />
        {revision && (
          <div
            className={`revision${quote.expiredAt || expired ? " invalid" : ""}`}
          >
            <HistoryIcon size={14} />
            <span>{revision}</span>
          </div>
        )}
        <ActionLink
          className="call"
          variant="solid"
          href={organizerBookingHref(
            workspaceHref,
            quote.inquiryId,
            "planning",
            quote.eventDayId,
          )}
        >
          View inquiry{" "}
          <svg
            aria-hidden="true"
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M10 4H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-5M14 3h7v7m0-7L10 14" />
          </svg>
        </ActionLink>
        {quote.conversationId && (
          <ActionLink
            className="subtle"
            href={organizerConversationHref(
              workspaceHref,
              quote.conversationId,
            )}
          >
            <svg
              aria-hidden="true"
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M21 11.8a9 9 0 0 1-9 9 9.6 9.6 0 0 1-4-.9L3 21l1.2-4.6A9 9 0 1 1 21 11.8Z" />
              <path d="M8 12h.1m3.9 0h.1m3.9 0h.1" />
            </svg>{" "}
            Open conversation
          </ActionLink>
        )}
      </div>
    </>
  );
}
