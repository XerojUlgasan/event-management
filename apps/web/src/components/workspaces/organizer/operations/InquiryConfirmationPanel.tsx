import { QuotationItemDay } from "../../../quotations/QuotationEventScope";
import { useEffect, useId, useRef, useState } from "react";
import { calendarDateInTimeZone } from "@event-management/contracts/calendar-date";
import type { ConfirmationState } from "@event-management/contracts/inquiry-confirmation";
import { ActionLink, Badge, Button, Icon, Input } from "@event-management/ui";
import {
  confirmInquiry,
  getInquiryConfirmation,
  saveInquiryBudgetReview,
} from "../../../../lib/data/booking-requests/inquiry-confirmation";
import { ApiError } from "../../../../lib/http/request";
import { formatEnPh } from "../../../../lib/utils/formatting/dates";
import { formatPesosFromMinor } from "../../../../lib/utils/formatting/money";
import "../../../../styles/workspaces/organizer/inquiry-confirmation.css";

type Scope = {
  organizerId: string;
  inquiryId: string;
  accepted: boolean;
  refreshVersion?: number;
  preparationHref?: string;
  onOpenPlanning?: (dayId?: string) => void;
  onOpenQuotes?: () => void;
  onChange: (confirmed: boolean) => void;
};

type Quote = NonNullable<ConfirmationState["currentQuote"]>;

type Blocker = ConfirmationState["blockers"][number];

type ScheduledDay = NonNullable<ConfirmationState["brief"]>["days"][number];

const dayStatus = {
  requested: "Requested",
  scheduled: "Scheduled",
  postponed: "Postponed",
  moved: "Moved",
  cancelled: "Cancelled",
};

const reviewDate = (date: string) =>
  formatEnPh(new Date(`${date}T00:00:00Z`), {
    dateStyle: "long",
    timeZone: "UTC",
  });

function budgetInCentavos(text: string) {
  // A bare amount follows the same PHP convention as the inquiry budget display.
  const amountText = text.replace(/^(?:PHP|₱)\s*|\s+PHP$/i, "");
  const match = /^(\d+|\d{1,3}(?:,\d{3})+)(?:\.(\d{1,2}))?$/.exec(amountText);

  if (!match) return null;

  const whole = Number(match[1].replaceAll(",", ""));
  const fraction = Number((match[2] ?? "").padEnd(2, "0"));
  const amount = whole * 100 + fraction;

  return Number.isSafeInteger(amount) ? amount : null;
}

function quoteTotal(quote: Quote) {
  if (quote.currency === "PHP") return formatPesosFromMinor(quote.totalMinor);

  if (/^[A-Z]{3}$/.test(quote.currency)) {
    const format = new Intl.NumberFormat("en-PH", {
      style: "currency",
      currency: quote.currency,
      currencyDisplay: "code",
    });
    const digits = format.resolvedOptions().maximumFractionDigits ?? 2;

    return format.format(quote.totalMinor / 10 ** digits);
  }

  return `${quote.totalMinor} minor units (${quote.currency})`;
}

function scheduledTime(day: ScheduledDay, timeZone: string) {
  const clock = (value: string) =>
    formatEnPh(new Date(value), {
      timeZone,
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    });

  const start = day.startsAt && clock(day.startsAt);
  const end = day.endsAt && clock(day.endsAt);
  const endDate =
    day.endsAt &&
    (day.endDate ?? calendarDateInTimeZone(new Date(day.endsAt), timeZone));
  const nextDay = endDate && day.date !== endDate ? " next day" : "";
  const zone = timeZone === "Asia/Manila" ? "PHT" : timeZone;

  if (start && end) return `${start} – ${end}${nextDay} ${zone}`;

  if (start) return `Starts ${start} ${zone}`;

  if (end) return `Ends ${end}${nextDay} ${zone}`;

  return "Time not recorded";
}

export default function InquiryConfirmationPanel(props: Scope) {
  return (
    <Confirmation
      key={JSON.stringify([props.organizerId, props.inquiryId])}
      {...props}
    />
  );
}

function Confirmation({
  organizerId,
  inquiryId,
  accepted,
  refreshVersion,
  preparationHref,
  onOpenPlanning,
  onOpenQuotes,
  onChange,
}: Scope) {
  const [data, setData] = useState<ConfirmationState>();
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [pending, setPending] = useState<"budget" | "confirm">();
  const [attempt, setAttempt] = useState(0);
  const [loadedKey, setLoadedKey] = useState<string>();
  const loadKey = JSON.stringify([refreshVersion, attempt]);
  const loading = loadedKey !== loadKey;
  const flight = useRef(false);
  const confirmedHeading = useRef<HTMLHeadingElement>(null);
  const focusConfirmation = useRef(false);
  const confirmHintId = useId();

  useEffect(() => {
    // Read a shell refresh after any in-flight write has returned its new revision.
    if (pending || !loading) return;

    let current = true;

    getInquiryConfirmation(organizerId, inquiryId).then(
      (result) => {
        if (!current || flight.current) return;

        setData(result);
        setError("");
        setConflict(false);
        setLoadedKey(loadKey);
      },
      (cause: unknown) => {
        if (!current || flight.current) return;

        if (cause instanceof ApiError && [401, 403, 404].includes(cause.status))
          setData(undefined);

        setError(
          cause instanceof Error
            ? cause.message
            : "Unable to load booking confirmation.",
        );
        setConflict(true);
        setLoadedKey(loadKey);
      },
    );

    return () => {
      current = false;
    };
  }, [organizerId, inquiryId, loadKey, loading, pending]);

  useEffect(() => {
    if (!data?.brief || !focusConfirmation.current) return;

    focusConfirmation.current = false;
    confirmedHeading.current?.focus();
  }, [data]);

  function refresh() {
    setError("");
    setAttempt((value) => value + 1);
  }

  async function save(
    operation: "budget" | "confirm",
    action: () => Promise<ConfirmationState>,
  ) {
    if (flight.current) return;

    flight.current = true;
    setPending(operation);
    setError("");

    try {
      const result = await action();
      focusConfirmation.current = operation === "confirm";
      setData(result);
      onChange(!!result.brief);
    } catch (cause) {
      setConflict(
        cause instanceof ApiError && [403, 404, 409].includes(cause.status),
      );
      setError(
        cause instanceof Error ? cause.message : "Unable to save your changes.",
      );
    } finally {
      flight.current = false;
      setPending(undefined);
    }
  }

  const quote = data?.currentQuote;
  const brief = data?.brief;
  const confirmedQuote = brief?.quotation;

  const allScheduled = brief?.days.every(
    ({ status }) => status === "scheduled",
  );

  const openScheduledDays = confirmedQuote ? onOpenPlanning : undefined;
  const preparation =
    data && (confirmedQuote || accepted) ? preparationHref : undefined;
  const agreedBudget = data?.budget.agreed?.trim() ?? "";
  const budgetMinor = budgetInCentavos(agreedBudget);
  const excess =
    quote?.currency === "PHP" && budgetMinor !== null
      ? quote.totalMinor - budgetMinor
      : 0;
  const confirmHint = !data
    ? ""
    : data.blockers.length || !quote
      ? "Finish the booking review first."
      : !data.budget.reviewed
        ? "Review the budget first."
        : !data.canConfirm
          ? "This booking is not ready to confirm."
          : "";
  const busy = !!pending || loading;
  const canConfirm = data?.canConfirm && !confirmHint && !conflict && !busy;

  return (
    <section className="inquiry-confirmation" aria-label="Booking confirmation">
      {error && (
        <div className="inquiry-drawer-error">
          <p role="alert">{error}</p>
          <Button
            variant="secondary"
            size="small"
            disabled={busy}
            onClick={refresh}
          >
            {data ? "Refresh" : "Try again"}
          </Button>
        </div>
      )}
      {loading && !pending && (
        <p role="status">
          {data ? "Refreshing confirmation…" : "Loading confirmation…"}
        </p>
      )}
      {brief && confirmedQuote && (
        <>
          <div className="confirmation-notice confirmation-success-heading">
            <Icon name="check" size={23} />
            <div>
              <h2 ref={confirmedHeading} tabIndex={-1}>
                Booking confirmed
              </h2>
              {allScheduled && brief.days.length > 0 && (
                <p>
                  {brief.days.length === 1
                    ? "The event day is scheduled."
                    : `All ${brief.days.length} event days are scheduled.`}
                </p>
              )}
            </div>
          </div>
          {brief.days.length > 0 && (
            <ul className="confirmation-scheduled-days" aria-label="Event days">
              {brief.days.map((day) => (
                <li key={day.id}>
                  <strong>
                    <time dateTime={day.date}>{reviewDate(day.date)}</time>
                  </strong>
                  <small>{scheduledTime(day, brief.timeZone)}</small>
                  <Badge
                    tone={day.status === "scheduled" ? "success" : "neutral"}
                  >
                    {dayStatus[day.status]}
                  </Badge>
                </li>
              ))}
            </ul>
          )}
          <dl className="confirmation-facts">
            <div>
              <dt>Quote v{confirmedQuote.version}</dt>
              <dd>{quoteTotal(confirmedQuote)}</dd>
            </div>
          </dl>
          <section
            className="confirmation-handoff"
            aria-label="Confirmed quotation items"
          >
            <h3>Confirmed quote</h3>
            {confirmedQuote.baseMinor > 0 && (
              <p>
                Package base: {formatPesosFromMinor(confirmedQuote.baseMinor)}
              </p>
            )}
            <ul>
              {confirmedQuote.items.map((item, index) => (
                <li key={`${item.description}-${index}`}>
                  {item.description} ·{" "}
                  {item.amountMinor === null
                    ? "Unpriced"
                    : formatPesosFromMinor(
                        item.direction === "deduct"
                          ? -item.amountMinor
                          : item.amountMinor,
                      )}
                  <QuotationItemDay
                    scope={confirmedQuote.scope}
                    organizer
                    eventDayId={item.eventDayId}
                    eventDayIds={
                      "eventDayIds" in item
                        ? (item.eventDayIds as string[])
                        : undefined
                    }
                  />
                </li>
              ))}
            </ul>
          </section>
          {brief.tasks.length > 0 && (
            <section className="confirmation-handoff">
              <h3>Handoff tasks</h3>
              <ul>
                {brief.tasks.map(({ action, dueOn }, index) => (
                  <li key={`${action}-${index}`}>
                    {action}
                    {dueOn && (
                      <small>
                        Due <time dateTime={dueOn}>{reviewDate(dueOn)}</time>
                      </small>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
      {data?.readOnly && !data.brief && (
        <div className="confirmation-terminal">
          <h2>{accepted ? "Booking confirmed" : "Inquiry closed"}</h2>
        </div>
      )}
      {data && !data.readOnly && !data.brief && (
        <div className="confirmation-grid">
          <section className="confirmation-review">
            <h2>Booking review</h2>
            {data.blockers.length > 0 ? (
              <ConfirmationBlockers
                blockers={data.blockers}
                onOpenPlanning={onOpenPlanning}
                onOpenQuotes={onOpenQuotes}
              />
            ) : (
              <p className="confirmation-notice">
                <Icon name="check" size={16} />
                {data.dayCount === 1
                  ? "1 day checked"
                  : `All ${data.dayCount} days checked`}
              </p>
            )}
          </section>
          <section className="confirmation-budget">
            <h2>Budget</h2>
            <dl className="confirmation-facts">
              <div>
                <dt>Agreed</dt>
                <dd>
                  {budgetMinor === null
                    ? agreedBudget || "Not provided"
                    : formatPesosFromMinor(budgetMinor)}
                </dd>
              </div>
              {quote && (
                <div>
                  <dt>Quote v{quote.version}</dt>
                  <dd>{quoteTotal(quote)}</dd>
                </div>
              )}
            </dl>
            {excess > 0 && (
              <div className="confirmation-budget-warning">
                <p>
                  The quote exceeds the agreed budget by{" "}
                  {formatPesosFromMinor(excess)}.
                </p>
                {onOpenQuotes && (
                  <Button variant="link" onClick={onOpenQuotes}>
                    Review prices
                  </Button>
                )}
              </div>
            )}
            <label className="confirmation-budget-check">
              <Input
                variant="plain"
                name="budget-check"
                type="checkbox"
                checked={data.budget.reviewed}
                disabled={!quote || busy || conflict}
                onChange={(event) => {
                  if (!quote) return;

                  const reviewed = event.currentTarget.checked;
                  void save("budget", () =>
                    saveInquiryBudgetReview(organizerId, inquiryId, {
                      quotationId: quote.id,
                      budgetRevision: data.budget.revision,
                      reviewed,
                    }),
                  );
                }}
              />
              Budget reviewed
            </label>
            {pending === "budget" && <p role="status">Saving budget review…</p>}
            <div className="confirmation-actions">
              {confirmHint && <p id={confirmHintId}>{confirmHint}</p>}
              <Button
                aria-describedby={confirmHint ? confirmHintId : undefined}
                disabled={!canConfirm}
                pending={pending === "confirm"}
                onClick={() => {
                  if (!quote || !canConfirm) return;

                  void save("confirm", () =>
                    confirmInquiry(organizerId, inquiryId, {
                      quotationId: quote.id,
                      budgetRevision: data.budget.revision,
                    }),
                  );
                }}
              >
                {pending === "confirm"
                  ? "Confirming…"
                  : `Confirm ${data.dayCount} ${data.dayCount === 1 ? "day" : "days"}`}
              </Button>
            </div>
          </section>
        </div>
      )}
      {(openScheduledDays || preparation) && (
        <div className="confirmation-links">
          {openScheduledDays && (
            <Button variant="secondary" onClick={() => openScheduledDays()}>
              View scheduled days
            </Button>
          )}
          {preparation && (
            <ActionLink href={preparation} variant="solid">
              Open preparation
            </ActionLink>
          )}
        </div>
      )}
    </section>
  );
}

function ConfirmationBlockers({
  blockers,
  onOpenPlanning,
  onOpenQuotes,
}: Pick<Scope, "onOpenPlanning" | "onOpenQuotes"> & { blockers: Blocker[] }) {
  const days = new Map<string, { date: string; messages: string[] }>();
  const planning = [];
  const quotes = [];

  for (const blocker of blockers) {
    if (blocker.kind === "day") {
      const day = days.get(blocker.dayId);

      if (day) day.messages.push(blocker.message);
      else
        days.set(blocker.dayId, {
          date: blocker.date,
          messages: [blocker.message],
        });
    } else if (blocker.kind === "planning") {
      planning.push(blocker.message);
    } else {
      quotes.push(blocker.message);
    }
  }

  return (
    <ul className="inquiry-confirmation-blockers">
      {[...days]
        .sort(([, left], [, right]) => left.date.localeCompare(right.date))
        .map(([dayId, { date, messages }]) => (
          <li key={dayId}>
            <div>
              <strong>
                <time dateTime={date}>{reviewDate(date)}</time>
              </strong>
              {messages.map((message) => (
                <small key={message}>{message}</small>
              ))}
            </div>
            {onOpenPlanning && (
              <Button variant="link" onClick={() => onOpenPlanning(dayId)}>
                Review{" "}
                {formatEnPh(new Date(`${date}T00:00:00Z`), {
                  month: "short",
                  day: "numeric",
                  timeZone: "UTC",
                })}
              </Button>
            )}
          </li>
        ))}
      {planning.length > 0 && (
        <li>
          <div>
            <strong>Planning</strong>
            {planning.map((message) => (
              <small key={message}>{message}</small>
            ))}
          </div>
          {onOpenPlanning && (
            <Button variant="link" onClick={() => onOpenPlanning()}>
              Open Planning
            </Button>
          )}
        </li>
      )}
      {quotes.length > 0 && (
        <li>
          <div>
            <strong>Quote</strong>
            {quotes.map((message) => (
              <small key={message}>{message}</small>
            ))}
          </div>
          {onOpenQuotes && (
            <Button variant="link" onClick={onOpenQuotes}>
              Open Quotes
            </Button>
          )}
        </li>
      )}
    </ul>
  );
}
