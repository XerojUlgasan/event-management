import "../../styles/booking-requests/booking-flow-dialog.css";
import { createPortal } from "react-dom";
import { CatalogPhoto } from "../booking-requests/BookingOverview";
import {
  useId,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";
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
  payDownPayment,
  respondToQuotation,
} from "../../lib/data/quotations/quotations";
import { formatEnPhDateTime } from "../../lib/utils/formatting/dates";
import { formatQuotationMoney } from "../../lib/utils/formatting/money";
import { bookingEventDayStatusLabels } from "../booking-requests/BookingRequestDisplay";
import {
  QuotationComposer,
  type QuotationDraftNavigation,
} from "./QuotationComposer";
import { QuotationDayRow } from "./QuotationDayRow";
import { QuoteLine } from "./QuoteLine";
import { groupedQuotationLines } from "./quotation-lines";
import { quotationPaymentLines } from "./quotation-payment-lines";
import {
  CHECKOUT_CLOSED_MESSAGE,
  CHECKOUT_ENDED_MESSAGE,
  getQuotationPaymentState,
  quotationCheckoutHoldCopy,
  quotationPaymentConfirmed,
  useQuotationDeadline,
} from "./use-quotation-deadline";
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
  /** Organizer only: why quotation writes are off. Keeps the composer open. */
  blockedReason?: string;
  showHeading?: boolean;
  conversationFooter?: HTMLElement | null;
  planningRevision?: number;
  onQuotationSent?: () => void;
  onPaymentConfirmed?: () => void;
  onOpenPlanning?: (id?: string) => void;
  onEditingChange?: (editing: boolean) => void;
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
  blockedReason,
  showHeading = true,
  conversationFooter,
  planningRevision,
  onQuotationSent,
  onPaymentConfirmed,
  onOpenPlanning,
  onEditingChange,
  draftNavigationRef,
}: Props) {
  const lineId = useId();
  const [versions, setVersions] = useState<BookingQuotation[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [selected, select] = useState(quotationId);
  const [editing, edit] = useState(false);
  const [loading, load] = useState(true);
  const [error, fail] = useState("");
  const [reload, retry] = useState(0);
  const refreshedCheckoutEndsRef = useRef(new Set<string>());
  const paymentConfirmedRef = useRef<string | null>(null);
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

  const confirmedPaymentKey =
    current && quotationPaymentConfirmed(current)
      ? `${current.id}:${current.version}`
      : null;

  useEffect(() => {
    if (
      !confirmedPaymentKey ||
      !onPaymentConfirmed ||
      paymentConfirmedRef.current === confirmedPaymentKey
    )
      return;

    paymentConfirmedRef.current = confirmedPaymentKey;
    onPaymentConfirmed();
  }, [confirmedPaymentKey, onPaymentConfirmed]);

  const latest = current ?? versions[0] ?? null;
  const referenceOffer =
    current ?? (latest?.status === "outdated" ? latest : null);

  const quote = versions.find((q) => q.id === selected) ?? latest;

  const active = days
    .filter((d) => d.status === "requested" || d.status === "scheduled")
    .sort((a, b) => a.date.localeCompare(b.date));

  const editable = admin && organizerId && !readOnly && active.length > 0;

  const composing = !!(editable && editing);

  useEffect(() => {
    onEditingChange?.(composing);

    return () => onEditingChange?.(false);
  }, [composing, onEditingChange]);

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

  if (composing)
    return (
      <QuotationComposer
        key={planningRevision}
        blockedReason={blockedReason}
        bookingId={bookingId}
        organizerId={organizerId}
        days={active}
        dayDecisions={dayDecisions}
        referenceOffer={referenceOffer}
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
        {showHeading && <h2>Quotation</h2>}
        <p>
          {editable
            ? "Confirm each requested day in Planning, then prepare one quotation for the booking."
            : "No quotation has been sent for this booking."}
        </p>
        {editable && (
          <Button
            disabled={!!blockedReason}
            aria-describedby={blockedReason ? lineId : undefined}
            onClick={() => edit(true)}
          >
            Prepare quotation
          </Button>
        )}
        {editable && blockedReason && <p id={lineId}>{blockedReason}</p>}
      </section>
    );
  }

  return (
    <section className="bq" aria-label="Booking quotation">
      {editable && blockedReason && <p id={lineId}>{blockedReason}</p>}
      <Offer
        key={quote.id}
        quote={quote}
        admin={admin}
        days={days}
        timeZone={timeZone}
        showHeading={showHeading}
        conversationFooter={conversationFooter}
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
                  {q.id === latest?.id ? " · Latest" : ""}
                </option>
              ))}
            </Select>
          ) : (
            <small>Version {quote.version}</small>
          )
        }
        staffAction={
          (quote.status === "superseded" || quote.status === "outdated") &&
          latest &&
          latest.id !== quote.id ? (
            <Button onClick={() => select(latest.id)}>
              View latest version
            </Button>
          ) : editable ? (
            <Button
              icon="edit"
              disabled={!!blockedReason}
              aria-describedby={blockedReason ? lineId : undefined}
              onClick={() => edit(true)}
            >
              {latest?.status === "outdated"
                ? "Prepare new version"
                : "Revise quotation"}
            </Button>
          ) : undefined
        }
        onResponse={(next) =>
          setVersions((all) => all.map((q) => (q.id === next.id ? next : q)))
        }
        onCheckoutEnded={(key) => {
          if (refreshedCheckoutEndsRef.current.has(key)) return;

          refreshedCheckoutEndsRef.current.add(key);
          retry((v) => v + 1);
        }}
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
  showHeading,
  conversationFooter,
  versionControl,
  staffAction,
  onResponse,
  onCheckoutEnded,
}: {
  quote: BookingQuotation;
  admin: boolean;
  days: Props["days"];
  timeZone: string;
  showHeading: boolean;
  conversationFooter?: HTMLElement | null;
  versionControl: ReactNode;
  staffAction: ReactNode;
  onResponse: (next: BookingQuotation) => void;
  onCheckoutEnded: (key: string) => void;
}) {
  const holdDescriptionId = useId();
  const [action, setAction] = useState<Action>();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [paying, setPaying] = useState(false);
  const [error, fail] = useState("");
  const [paymentError, setPaymentError] = useState("");
  const payment = q.payment;
  const { now } = useQuotationDeadline(q);
  const paymentState = getQuotationPaymentState(q, now, admin);
  const {
    awaitingDeposit,
    old,
    outdated,
    expired,
    canContinueCheckout,
    canPay,
    showCheckoutEnded,
    showCheckoutNotice,
    buttonLabel,
    venueUnavailableMessage,
    checkoutRemainingMs,
  } = paymentState;
  const ready = !old && !outdated && !expired && q.canRespond;
  const canWithdraw = !old && !outdated && !expired && q.canWithdraw;
  const holdCopy = canContinueCheckout
    ? quotationCheckoutHoldCopy(q, checkoutRemainingMs, timeZone)
    : null;

  useEffect(() => {
    if (!showCheckoutEnded || !payment?.checkoutEndsAt) return;

    onCheckoutEnded(`${q.id}:${payment.checkoutEndsAt}`);
  }, [showCheckoutEnded, payment?.checkoutEndsAt, q.id, onCheckoutEnded]);

  const paymentAction = showCheckoutEnded ? (
    <p role="status">{CHECKOUT_ENDED_MESSAGE}</p>
  ) : showCheckoutNotice ? (
    <p role="status">{CHECKOUT_CLOSED_MESSAGE}</p>
  ) : (
    canPay &&
    buttonLabel && (
      <div className="quotation-checkout-action">
        {holdCopy && (
          <>
            <p className="quotation-checkout-hold" aria-hidden="true">
              {holdCopy.countdown}
            </p>
            <p id={holdDescriptionId} className="quotation-sr-only">
              {holdCopy.endDescription}
            </p>
          </>
        )}
        <Button
          pending={paying}
          aria-describedby={holdCopy ? holdDescriptionId : undefined}
          onClick={() => void checkout()}
        >
          {buttonLabel}
        </Button>
        {paymentError && <p role="alert">{paymentError}</p>}
      </div>
    )
  );

  const state = (() => {
    if (old) return "Previous version";

    if (outdated) return "Outdated";

    if (expired) return "Expired";

    if (q.withdrawnAt) return "Approval withdrawn";

    if (q.customerResponse === "accepted") return "Accepted";

    if (q.customerResponse === "declined") return "Declined";

    if (q.customerResponse === "changes_requested") return "Changes requested";

    if (ready) return admin ? "Awaiting customer" : "Awaiting your reply";

    return "Unavailable";
  })();

  const tone: BadgeTone =
    state === "Accepted"
      ? "success"
      : state === "Declined"
        ? "danger"
        : state === "Awaiting customer" ||
            state === "Awaiting your reply" ||
            state === "Changes requested"
          ? "warning"
          : "neutral";

  function close() {
    if (!busy) {
      setAction(undefined);
      setNote("");
      fail("");
    }
  }
  async function checkout() {
    if (!canPay || paying) return;

    setPaying(true);
    setPaymentError("");

    try {
      const { checkoutUrl } = await payDownPayment(q.id);
      const destination = new URL(checkoutUrl);

      if (destination.protocol !== "https:")
        throw new Error("The checkout link is unavailable.");

      window.location.assign(destination.href);
    } catch (cause) {
      setPaymentError(
        cause instanceof Error ? cause.message : "Could not open checkout.",
      );
      setPaying(false);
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
              {showHeading && <h2>Quotation</h2>}
              <Badge tone={tone} role="status">
                {state}
              </Badge>
            </div>
            {versionControl}
          </header>
          {outdated && (
            <p className="quotation-changes-copy quotation-outdated-notice">
              {admin
                ? "The booking changed after this quotation was sent. Send an updated quotation."
                : "The booking changed after this quotation was sent. The organizer will send a new one."}
            </p>
          )}
          {venueUnavailableMessage && (
            <p role="alert" className="quotation-venue-unavailable-alert">
              {venueUnavailableMessage}
            </p>
          )}
          <div className="quotation-day-list">
            {q.days.map((d, index) => {
              const status =
                days?.find(({ id }) => id === d.eventDayId)?.status ??
                (d.agreedAmountMinor != null ? "scheduled" : undefined);

              const dayLabel =
                status && status in bookingEventDayStatusLabels
                  ? bookingEventDayStatusLabels[
                      status as keyof typeof bookingEventDayStatusLabels
                    ]
                  : "Quoted";

              return (
                <details
                  key={d.id}
                  className="bq-day"
                  open={index === 0 ? true : undefined}
                >
                  <summary className="quotation-day-row">
                    <QuotationDayRow
                      day={d}
                      timeZone={timeZone}
                      number={index + 1}
                      status={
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
                      }
                    />
                    <Icon name="chevron" size={17} />
                  </summary>
                  <div className="quotation-day-lines">
                    {d.venue && d.venue.venueKind !== "none" && (
                      <p>
                        {d.venue.venueKind === "help_requested"
                          ? "Help finding a venue requested"
                          : d.venue.venueKind === "customer_provided"
                            ? `Customer-provided venue · ${d.venue.venueName} · ${d.venue.address}`
                            : `Venue · ${d.venue.venueName} · ${d.venue.venueKind === "included" ? "included in package" : "separate venue"}`}
                      </p>
                    )}
                    {d.setup && <p>{d.setup}</p>}
                    {groupedQuotationLines(d.items).map(
                      ({ item, indented }, index) => (
                        <QuoteLine
                          key={item.id}
                          item={item}
                          amount={item.amountMinor}
                          indented={indented}
                          thumbnail={
                            conversationFooter &&
                            index < 5 &&
                            (item.type === "package" ||
                              item.type === "service") ? (
                              <CatalogPhoto
                                kind={item.type}
                                id={
                                  item.type === "package"
                                    ? item.packageId
                                    : item.serviceId
                                }
                              />
                            ) : null
                          }
                        />
                      ),
                    )}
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

          {old ? (
            <p>Only the latest version can receive a response.</p>
          ) : outdated ||
            venueUnavailableMessage ? null : showCheckoutEnded ? null : payment?.pendingCheckout &&
            !canContinueCheckout ? (
            <p>
              Payment is in progress. Approval withdrawal is unavailable until
              checkout closes.
            </p>
          ) : expired && !canContinueCheckout ? (
            <p>This quotation has expired. A new version is needed.</p>
          ) : canWithdraw ? (
            <p>
              {awaitingDeposit
                ? "Quotation accepted. The booking is awaiting the down payment."
                : payment?.autoConfirm
                  ? "Down payment covered. The booking is awaiting automatic confirmation."
                  : "Quotation accepted. The organizer confirms the booking separately."}
            </p>
          ) : state === "Accepted" && payment?.required && !awaitingDeposit ? (
            <p>Down payment covered.</p>
          ) : !admin && q.customerResponse === "changes_requested" ? (
            <p>
              Your changes were requested. Wait for the organizer to respond
              with an updated quotation.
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
            ...quotationPaymentLines(q),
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
                {!conversationFooter && (
                  <Button icon="check" onClick={() => setAction("accepted")}>
                    Accept quotation
                  </Button>
                )}
                <Button
                  variant="secondary"
                  onClick={() => setAction("changes_requested")}
                >
                  Request changes
                </Button>
                <Button variant="link" onClick={() => setAction("declined")}>
                  Decline
                </Button>
              </div>
            ) : !admin &&
              ((!conversationFooter && paymentAction) || canWithdraw) ? (
              <div className="quotation-customer-actions">
                {!conversationFooter && paymentAction}
                {canWithdraw && (
                  <Button
                    variant="secondary"
                    disabled={paying}
                    onClick={() => setAction("withdraw")}
                  >
                    Withdraw approval
                  </Button>
                )}
              </div>
            ) : null)
          }
        >
          <strong className="booking-summary-total">
            {formatQuotationMoney(q.totalAmountMinor)}
          </strong>
        </PriceSummaryCard>
      </div>
      {conversationFooter &&
        !admin &&
        ready &&
        createPortal(
          <footer className="event-actions">
            <div>
              <span>Quotation total</span>
              <strong>{formatQuotationMoney(q.totalAmountMinor)}</strong>
            </div>
            <Button icon="check" onClick={() => setAction("accepted")}>
              Accept quotation
            </Button>
          </footer>,
          conversationFooter,
        )}
      {conversationFooter &&
        paymentAction &&
        payment &&
        createPortal(
          <footer className="event-actions">
            <div>
              <span>Down payment due</span>
              <strong>{formatQuotationMoney(payment.dueMinor)}</strong>
            </div>
            <div>{paymentAction}</div>
          </footer>,
          conversationFooter,
        )}
      {action && (
        <Dialog
          className="booking-flow-dialog"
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
              Accept {formatQuotationMoney(q.totalAmountMinor)} for all{" "}
              {q.days.length} event days?{" "}
              {payment?.required
                ? payment.dueMinor > 0
                  ? `The down payment still due is ${formatQuotationMoney(payment.dueMinor)}. You can pay after accepting.`
                  : payment.autoConfirm
                    ? "Your previous payment covers the deposit. Accepting will automatically confirm the booking if it is ready."
                    : "Your previous payment covers the deposit. The organizer confirms the booking after you accept."
                : "The organizer confirms the booking after you accept."}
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
