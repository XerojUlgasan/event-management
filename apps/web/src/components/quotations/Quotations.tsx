import { useEffect, useState, type ReactNode, type Ref } from "react";
import {
  Badge,
  Button,
  Dialog,
  Icon,
  PriceSummaryCard,
  Select,
  Textarea,
  type BadgeTone,
} from "@event-management/ui";
import type { EventDayDecision } from "@event-management/contracts/inquiry-workflow";
import type {
  BookingQuotation,
  QuotationResponseInput,
} from "@event-management/contracts/quotations";
import { MAX_QUOTATION_REASON_LENGTH } from "@event-management/contracts/quotations";
import {
  getQuotations,
  respondToQuotation,
} from "../../lib/data/quotations/quotations";
import {
  formatClockTime,
  formatEnPhDateTime,
} from "../../lib/utils/formatting/dates";
import { localInput } from "../../lib/utils/event-days/event-day-time";
import { bookingEventDayStatusLabels } from "../booking-requests/BookingRequestDisplay";
import {
  QuotationComposer,
  type QuotationDraftNavigation,
} from "./QuotationComposer";
import { QuoteLine, quoteMoney } from "./QuoteLine";
import "../../styles/quotations/quotations.css";
import "../../styles/quotations/booking-summary.css";

type Props = {
  bookingId: string;
  admin: boolean;
  organizerId?: string;
  quotationId?: string;
  days?: { id: string; date: string; status: string }[];
  dayDecisions?: EventDayDecision[];
  timeZone?: string;
  readOnly?: boolean;
  planningRevision?: number;
  onQuotationSent?: () => void;
  onOpenPlanning?: (id?: string) => void;
  draftNavigationRef?: Ref<QuotationDraftNavigation>;
};

export function Quotations(props: Props) {
  return (
    <History
      key={[
        props.bookingId,
        props.organizerId,
        props.quotationId,
        props.admin,
      ].join(":")}
      {...props}
    />
  );
}

function History({
  bookingId,
  admin,
  organizerId,
  quotationId,
  days = [],
  dayDecisions,
  timeZone = "Asia/Manila",
  readOnly,
  planningRevision,
  onQuotationSent,
  onOpenPlanning,
  draftNavigationRef,
}: Props) {
  const [versions, setVersions] = useState<BookingQuotation[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [selected, select] = useState(quotationId);
  const [editing, edit] = useState(false);
  const [loading, load] = useState(true);
  const [error, fail] = useState("");
  const [reload, retry] = useState(0);
  useEffect(() => {
    let alive = true;
    load(true);
    fail("");
    getQuotations(bookingId, admin, { organizerId, quotationId })
      .then((result) => {
        if (!alive) return;

        if (
          result.bookingRequestId !== bookingId ||
          result.quotations.some((q) => q.bookingRequestId !== bookingId) ||
          (result.currentOffer &&
            result.currentOffer.bookingRequestId !== bookingId)
        )
          throw new Error("This quotation is unavailable.");

        const list = result.quotations;

        if (quotationId && !list.some((q) => q.id === quotationId))
          throw new Error("This quotation is unavailable.");

        setVersions(
          result.currentOffer &&
            !list.some((q) => q.id === result.currentOffer?.id)
            ? [result.currentOffer, ...list]
            : list,
        );
        setCursor(result.nextCursor);
      })
      .catch((e) => {
        if (alive) fail(e.message);
      })
      .finally(() => {
        if (alive) load(false);
      });

    return () => {
      alive = false;
    };
  }, [bookingId, admin, organizerId, quotationId, reload, planningRevision]);
  async function older() {
    if (!cursor) return;

    load(true);

    try {
      const page = await getQuotations(bookingId, admin, {
        organizerId,
        cursor,
      });
      setVersions((v) => [...v, ...page.quotations]);
      setCursor(page.nextCursor);
    } catch (e) {
      fail(e instanceof Error ? e.message : "Could not load history.");
    } finally {
      load(false);
    }
  }

  const current = versions.find((q) => q.status === "sent") ?? null;

  const quote =
    versions.find((q) => q.id === selected) ?? current ?? versions[0] ?? null;

  const active = days
    .filter((d) => d.status === "requested" || d.status === "scheduled")
    .sort((a, b) => a.date.localeCompare(b.date));

  const editable = admin && organizerId && !readOnly && active.length > 0;

  if (error)
    return (
      <div role="alert">
        {error}{" "}
        <Button variant="secondary" onClick={() => retry((v) => v + 1)}>
          Retry
        </Button>
      </div>
    );

  if (loading && !versions.length)
    return <p role="status">Loading quotation…</p>;

  if (editable && editing)
    return (
      <QuotationComposer
        key={planningRevision}
        bookingId={bookingId}
        organizerId={organizerId}
        days={active}
        dayDecisions={dayDecisions}
        currentOffer={current}
        navigationRef={draftNavigationRef}
        onOpenPlanning={onOpenPlanning}
        onClose={quote ? () => edit(false) : undefined}
        onSent={(q) => {
          edit(false);
          select(q.id);
          retry((v) => v + 1);
          onQuotationSent?.();
        }}
      />
    );

  if (!quote) {
    return (
      <section className="bq" aria-label="Booking quotation">
        <h2>Quotation</h2>
        <p>
          {editable
            ? "Confirm each requested day in Planning, then prepare one quotation for the booking."
            : "No quotation has been sent for this booking."}
        </p>
        {editable && (
          <Button onClick={() => edit(true)}>Prepare quotation</Button>
        )}
      </section>
    );
  }

  return (
    <section className="bq" aria-label="Booking quotation">
      <Offer
        key={quote.id}
        quote={quote}
        admin={admin}
        days={days}
        timeZone={timeZone}
        versionControl={
          versions.length > 1 ? (
            <Select
              aria-label="Quotation version"
              value={quote.id}
              onChange={(event) => select(event.target.value)}
            >
              {versions.map((q) => (
                <option value={q.id} key={q.id}>
                  Version {q.version}
                  {q.status === "sent" ? " · Latest" : ""}
                </option>
              ))}
            </Select>
          ) : (
            <small>Version {quote.version}</small>
          )
        }
        staffAction={
          quote.status === "superseded" && current ? (
            <Button onClick={() => select(current.id)}>
              View latest version
            </Button>
          ) : editable ? (
            <Button icon="edit" onClick={() => edit(true)}>
              Revise quotation
            </Button>
          ) : undefined
        }
        onResponse={(next) =>
          setVersions((all) => all.map((q) => (q.id === next.id ? next : q)))
        }
      />
      {cursor && (
        <Button variant="ghost" pending={loading} onClick={older}>
          Load older versions
        </Button>
      )}
    </section>
  );
}

const labels = {
  accepted: "Accept quotation",
  declined: "Decline quotation",
  changes_requested: "Request changes",
  withdraw: "Withdraw approval",
};

type Action = QuotationResponseInput["action"];

function Offer({
  quote: q,
  admin,
  days,
  timeZone,
  versionControl,
  staffAction,
  onResponse,
}: {
  quote: BookingQuotation;
  admin: boolean;
  days: Props["days"];
  timeZone: string;
  versionControl: ReactNode;
  staffAction: ReactNode;
  onResponse: (next: BookingQuotation) => void;
}) {
  const [action, setAction] = useState<Action>();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState("");
  const [now, update] = useState(Date.now);
  useEffect(() => {
    if (!q.expiresAt || !q.canRespond) return;

    const delay = Date.parse(q.expiresAt) - Date.now();

    if (delay < 0) return;

    const timer = setTimeout(() => update(Date.now()), delay + 1);

    return () => clearTimeout(timer);
  }, [q.expiresAt, q.canRespond]);
  const outdated = q.status === "outdated";
  const expired =
    !outdated &&
    !!q.expiresAt &&
    Date.parse(q.expiresAt) <= now &&
    !q.customerResponse;
  const old = q.status === "superseded";
  const ready = !old && !outdated && !expired && q.canRespond;

  const state = (() => {
    if (old) return "Previous version";

    if (outdated) return "Outdated";

    if (expired) return "Expired";

    if (q.withdrawnAt) return "Approval withdrawn";

    if (q.customerResponse === "accepted") return "Accepted";

    if (q.customerResponse === "declined") return "Declined";

    if (q.customerResponse === "changes_requested") return "Changes requested";

    return ready ? "Awaiting customer" : "Unavailable";
  })();

  const tone: BadgeTone =
    state === "Accepted"
      ? "success"
      : state === "Declined"
        ? "danger"
        : state === "Awaiting customer" || state === "Changes requested"
          ? "warning"
          : "neutral";

  function close() {
    if (!busy) {
      setAction(undefined);
      setNote("");
      fail("");
    }
  }
  async function respond() {
    if (!action || busy) return;

    if (action === "changes_requested" && !note.trim()) {
      fail("Describe the changes you need.");

      return;
    }

    setBusy(true);
    fail("");

    try {
      const { quotation } = await respondToQuotation(q.id, {
        action,
        message: note.trim() || null,
      });
      onResponse(quotation);
      setAction(undefined);
      setNote("");
    } catch (e) {
      fail(
        e instanceof Error
          ? e.message
          : "Could not send your response. Try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="booking-summary-layout quotation-offer">
        <div className="quotation-offer-main">
          <header className="quotation-offer-header">
            <div>
              <h2>Quotation</h2>
              <Badge tone={tone} role="status">
                {state}
              </Badge>
            </div>
            {versionControl}
          </header>
          <div className="quotation-day-list">
            {q.days.map((d, index) => {
              const date = new Date(d.eventDate + "T00:00:00Z");

              const datePart = (options: Intl.DateTimeFormatOptions) =>
                date.toLocaleDateString("en-PH", {
                  ...options,
                  timeZone: "UTC",
                });

              const status = days?.find(
                ({ id }) => id === d.eventDayId,
              )?.status;

              const dayLabel =
                status && status in bookingEventDayStatusLabels
                  ? bookingEventDayStatusLabels[
                      status as keyof typeof bookingEventDayStatusLabels
                    ]
                  : "Quoted";

              const time = (value: string) =>
                formatClockTime(localInput(value, timeZone).slice(11));

              return (
                <details
                  key={d.id}
                  className="bq-day"
                  open={index === 0 ? true : undefined}
                >
                  <summary>
                    <time className="bq-calendar" dateTime={d.eventDate}>
                      {datePart({ month: "short" })}
                      <b>{datePart({ day: "numeric" })}</b>
                    </time>
                    <span className="quotation-day-copy">
                      <span>
                        Day {index + 1} · {datePart({ weekday: "long" })}{" "}
                        <Badge
                          tone={
                            status === "scheduled"
                              ? "success"
                              : status === "declined"
                                ? "danger"
                                : "neutral"
                          }
                        >
                          {dayLabel}
                        </Badge>
                      </span>
                      <small>
                        {[
                          d.startsAt &&
                            d.endsAt &&
                            `${time(d.startsAt)} – ${time(d.endsAt)}`,
                          d.guestCount && `${d.guestCount} guests`,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </small>
                    </span>
                    <strong>{quoteMoney(d.totalAmountMinor)}</strong>
                    <Icon name="chevron" size={17} />
                  </summary>
                  <div className="quotation-day-lines">
                    {d.setup && <p>{d.setup}</p>}
                    {d.items.map((item) => (
                      <QuoteLine
                        key={item.id}
                        item={item}
                        amount={item.amountMinor}
                      />
                    ))}
                  </div>
                </details>
              );
            })}
          </div>
          {q.days.some((d) => d.revisionReason) && (
            <section className="quotation-changes-copy">
              <h3>What changed</h3>
              {q.days.map(
                (d, index) =>
                  d.revisionReason && (
                    <p key={d.id}>
                      Day {index + 1} · {d.revisionReason}
                    </p>
                  ),
              )}
            </section>
          )}
          {q.responseMessage && (
            <section className="quotation-changes-copy">
              <h3>{admin ? "Customer’s message" : "Your message"}</h3>
              <p>{q.responseMessage}</p>
            </section>
          )}
          {q.terms && (
            <section className="bq-terms">
              <h3>Terms</h3>
              <p>{q.terms}</p>
            </section>
          )}
          {old ? (
            <p>Only the latest version can receive a response.</p>
          ) : outdated ? (
            <p>
              {admin
                ? "The booking changed after this quotation was sent. Send an updated quotation."
                : "This quotation no longer matches your booking. Wait for an updated quotation from your organizer."}
            </p>
          ) : expired ? (
            <p>This quotation has expired. A new version is needed.</p>
          ) : q.canWithdraw ? (
            <p>
              Quotation accepted. The organizer confirms the booking separately.
            </p>
          ) : state === "Unavailable" ? (
            <p>
              This quotation is closed for responses. Contact the organizer to
              discuss the booking.
            </p>
          ) : null}
        </div>
        <PriceSummaryCard
          title={`Booking total · ${q.days.length} ${q.days.length === 1 ? "day" : "days"}`}
          className="booking-side-summary"
          items={[
            {
              id: "payment",
              label: "Down payment",
              value:
                q.downPaymentMinor === null
                  ? "None required"
                  : quoteMoney(q.downPaymentMinor),
            },
            {
              id: "balance",
              label: "Remaining balance",
              value: quoteMoney(q.totalAmountMinor - (q.downPaymentMinor ?? 0)),
            },
            {
              id: "validity",
              label: "Valid until",
              value: q.expiresAt
                ? formatEnPhDateTime(new Date(q.expiresAt), timeZone)
                : "No expiry",
            },
          ]}
          action={
            staffAction ||
            (!admin && ready ? (
              <div className="quotation-customer-actions">
                <Button icon="check" onClick={() => setAction("accepted")}>
                  Accept quotation
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => setAction("changes_requested")}
                >
                  Request changes
                </Button>
                <Button
                  variant="link"
                  className="bq-danger"
                  onClick={() => setAction("declined")}
                >
                  Decline
                </Button>
              </div>
            ) : !admin && q.canWithdraw ? (
              <Button variant="secondary" onClick={() => setAction("withdraw")}>
                Withdraw approval
              </Button>
            ) : null)
          }
        >
          <strong className="booking-summary-total">
            {quoteMoney(q.totalAmountMinor)}
          </strong>
        </PriceSummaryCard>
      </div>
      {action && (
        <Dialog
          title={labels[action]}
          onClose={close}
          actions={
            <>
              <Button variant="secondary" disabled={busy} onClick={close}>
                Back
              </Button>
              <Button
                variant={
                  action === "declined" || action === "withdraw"
                    ? "danger"
                    : "primary"
                }
                pending={busy}
                onClick={respond}
              >
                {labels[action]}
              </Button>
            </>
          }
        >
          {action === "accepted" ? (
            <p>
              Accept {quoteMoney(q.totalAmountMinor)} for all {q.days.length}{" "}
              event days?{" "}
              {q.downPaymentMinor
                ? "The required down payment is " +
                  quoteMoney(q.downPaymentMinor) +
                  "."
                : "No down payment is required."}{" "}
              This does not take payment or reserve dates.
            </p>
          ) : action === "withdraw" ? (
            <p>
              The organizer will need to send a new quotation for you to
              approve.
            </p>
          ) : (
            <label>
              {action === "changes_requested"
                ? "What would you like changed?"
                : "Reason (optional)"}
              <Textarea
                value={note}
                maxLength={MAX_QUOTATION_REASON_LENGTH}
                onChange={(e) => setNote(e.target.value)}
              />
            </label>
          )}
          {error && <p role="alert">{error}</p>}
        </Dialog>
      )}
    </>
  );
}
