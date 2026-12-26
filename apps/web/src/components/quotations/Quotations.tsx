import { useEffect, useState, type Ref } from "react";
import { Button, Dialog, Icon, Select, Textarea } from "@event-management/ui";
import type {
  BookingQuotation,
  QuotationResponseInput,
} from "@event-management/contracts/quotations";
import { MAX_QUOTATION_REASON_LENGTH } from "@event-management/contracts/quotations";
import {
  getQuotations,
  respondToQuotation,
} from "../../lib/data/quotations/quotations";
import { formatEnPhDateTime } from "../../lib/utils/formatting/dates";
import { bookingDate } from "../booking-requests/BookingRequestDisplay";
import {
  QuotationComposer,
  type QuotationDraftNavigation,
} from "./QuotationComposer";
import { QuoteLine, quoteMoney } from "./QuoteLine";
import "../../styles/quotations/quotations.css";

type Props = {
  bookingId: string;
  admin: boolean;
  organizerId?: string;
  quotationId?: string;
  days?: { id: string; date: string; status: string }[];
  readOnly?: boolean;
  planningRevision?: number;
  onQuotationSent?: () => void;
  /** Reloads the booking itself, so added or removed event days appear. */
  onRefreshBooking?: () => void;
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
  readOnly,
  planningRevision,
  onQuotationSent,
  onRefreshBooking,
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
  const [revision, loaded] = useState(0);
  const [unsaved, setUnsaved] = useState(false);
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
        loaded((v) => v + 1);

        // An open editor stays open even if a quotation is sent elsewhere.
        if (!result.currentOffer && !list.some((q) => q.status === "sent"))
          edit(true);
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

  const quote = versions.find((q) => q.id === selected) ?? current;

  const active = days
    .filter((d) => ["requested", "postponed"].includes(d.status))
    .sort((a, b) => a.date.localeCompare(b.date));

  const editable =
    admin &&
    organizerId &&
    !readOnly &&
    active.length > 0 &&
    !days.some((d) => d.status === "scheduled");

  const composing = editable && (!current || editing);

  const locked =
    !admin || !organizerId || !days.length || editable
      ? ""
      : days.some((d) => d.status === "scheduled")
        ? "This quotation is read-only because an event day has been scheduled."
        : readOnly
          ? "This booking is closed. Quotation changes are unavailable."
          : "No event days are open for quotation.";

  const lockNote = locked && (
    <p>
      {locked}
      {unsaved && " Your unsaved changes were not saved."}
    </p>
  );

  if (error && !(composing && revision))
    return (
      <div role="alert">
        {error}{" "}
        <Button variant="secondary" onClick={() => retry((v) => v + 1)}>
          Retry
        </Button>
      </div>
    );

  if (loading && !versions.length && !editing)
    return <p role="status">Loading quotation…</p>;

  if (composing)
    return (
      <QuotationComposer
        bookingId={bookingId}
        organizerId={organizerId}
        days={active}
        currentOffer={current}
        revision={revision}
        refreshError={error}
        onRefresh={() => {
          retry((v) => v + 1);
          onRefreshBooking?.();
        }}
        onUnsavedChange={setUnsaved}
        navigationRef={draftNavigationRef}
        onOpenPlanning={onOpenPlanning}
        onClose={
          current
            ? () => {
                edit(false);
                setUnsaved(false);
              }
            : undefined
        }
        onSent={(q) => {
          edit(false);
          select(q.id);
          retry((v) => v + 1);
          onQuotationSent?.();
        }}
      />
    );

  if (!quote)
    return (
      <>
        <p>No quotation has been sent for this booking.</p>
        {lockNote}
      </>
    );

  return (
    <section className="bq" aria-label="Booking quotation">
      <div className="bq-row">
        <span>Whole booking</span>
        {versions.length > 1 ? (
          <Select
            aria-label="Quotation version"
            value={quote.id}
            onChange={(e) => select(e.target.value)}
          >
            {versions.map((q) => (
              <option value={q.id} key={q.id}>
                Version {q.version}
                {q.status === "sent" ? " · Latest" : ""}
              </option>
            ))}
          </Select>
        ) : (
          <span>Version {quote.version}</span>
        )}
      </div>
      <Offer
        key={quote.id}
        quote={quote}
        admin={admin}
        onResponse={(next) =>
          setVersions((all) => all.map((q) => (q.id === next.id ? next : q)))
        }
      />
      {quote.status === "superseded" && current ? (
        <Button onClick={() => select(current.id)}>View latest version</Button>
      ) : editable ? (
        <Button icon="edit" onClick={() => edit(true)}>
          Revise quotation
        </Button>
      ) : (
        lockNote
      )}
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
  onResponse,
}: {
  quote: BookingQuotation;
  admin: boolean;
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
  const expired =
    q.expiresAt && Date.parse(q.expiresAt) <= now && !q.customerResponse;
  const old = q.status === "superseded";
  const ready = !old && !expired && q.canRespond;
  const state = old
    ? "Previous version"
    : q.withdrawnAt
      ? "Approval withdrawn"
      : q.customerResponse === "accepted"
        ? "Accepted"
        : q.customerResponse === "declined"
          ? "Declined"
          : q.customerResponse === "changes_requested"
            ? "Changes requested"
            : expired
              ? "Expired"
              : ready
                ? admin
                  ? "Awaiting response"
                  : "Ready for review"
                : "Needs review";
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
      <header className="bq-row bq-hero">
        <div>
          <small>Booking total</small>
          <strong>{quoteMoney(q.totalAmountMinor)}</strong>
          <small>
            {q.days.length} event day{q.days.length === 1 ? "" : "s"} ·{" "}
            {bookingDate(q.days[0].eventDate)}
            {q.days.length > 1
              ? " – " + bookingDate(q.days[q.days.length - 1].eventDate)
              : ""}
          </small>
        </div>
        <span role="status" className="bq-pill">
          {state}
        </span>
      </header>
      {q.responseMessage && (
        <div className="bq-note">
          <b>{admin ? "Customer’s message" : "Your message"}</b>
          <p>{q.responseMessage}</p>
        </div>
      )}
      {q.days.some((d) => d.revisionReason) && (
        <div className="bq-note">
          <b>What changed</b>
          {q.days.map(
            (d, i) =>
              d.revisionReason && (
                <p key={d.id}>
                  Day {i + 1} · {d.revisionReason}
                </p>
              ),
          )}
        </div>
      )}
      <div>
        {q.days.map((d, i) => {
          const date = new Date(d.eventDate + "T00:00:00Z");

          const part = (opts: Intl.DateTimeFormatOptions) =>
            date.toLocaleDateString("en-PH", { ...opts, timeZone: "UTC" });

          return (
            <details key={d.id} className="bq-day">
              <summary>
                <span className="bq-calendar">
                  {part({ month: "short" })}
                  <b>{part({ day: "numeric" })}</b>
                </span>
                <span>
                  Day {i + 1}
                  <small>
                    {part({ weekday: "long" })}
                    {d.guestCount ? " · " + d.guestCount + " guests" : ""}
                  </small>
                </span>
                <strong>{quoteMoney(d.totalAmountMinor)}</strong>
                <Icon name="chevron" size={17} />
              </summary>
              {d.startsAt && (
                <small>
                  {formatEnPhDateTime(new Date(d.startsAt))}
                  {d.endsAt
                    ? " – " + formatEnPhDateTime(new Date(d.endsAt))
                    : ""}
                </small>
              )}
              {d.setup && <p>{d.setup}</p>}
              {d.items.map((item) => (
                <QuoteLine
                  key={item.id}
                  item={item}
                  amount={item.amountMinor}
                />
              ))}
            </details>
          );
        })}
      </div>
      <div className="bq-bill">
        <div className="bq-row">
          Down payment
          <b>
            {q.downPaymentMinor === null
              ? "None required"
              : quoteMoney(q.downPaymentMinor)}
          </b>
        </div>
        {q.downPaymentMinor !== null && (
          <div className="bq-row">
            Remaining balance
            <b>{quoteMoney(q.totalAmountMinor - q.downPaymentMinor)}</b>
          </div>
        )}
        <div className="bq-row">
          Valid until
          <b>
            {q.expiresAt
              ? formatEnPhDateTime(new Date(q.expiresAt))
              : "No expiry"}
          </b>
        </div>
      </div>
      {q.terms && (
        <div className="bq-terms">
          <b>Terms</b>
          <p>{q.terms}</p>
        </div>
      )}
      {old ? (
        <p>Only the latest version can receive a response.</p>
      ) : expired ? (
        <p>This offer has expired. A new version is needed.</p>
      ) : q.customerResponse === "accepted" && !q.withdrawnAt ? (
        <p>
          Quotation accepted. The organizer confirms the booking separately.
        </p>
      ) : ready ? (
        <p>
          Accepting covers all event days. Booking confirmation is separate.
        </p>
      ) : null}
      {!admin && ready && (
        <div className="bq-actions">
          <Button icon="check" onClick={() => setAction("accepted")}>
            Accept quotation
          </Button>
          <Button
            variant="secondary"
            aria-label="Request changes"
            title="Request changes"
            icon="edit"
            onClick={() => setAction("changes_requested")}
          />
          <Button
            variant="secondary"
            className="bq-danger"
            aria-label="Decline"
            title="Decline"
            icon="close"
            onClick={() => setAction("declined")}
          />
        </div>
      )}
      {!admin && q.canWithdraw && (
        <Button variant="secondary" onClick={() => setAction("withdraw")}>
          Withdraw approval
        </Button>
      )}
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
