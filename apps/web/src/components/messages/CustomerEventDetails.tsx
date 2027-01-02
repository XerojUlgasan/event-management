import { useEffect, useId, useState, useRef } from "react";
import { Button, Badge, Icon, ActionLink } from "@event-management/ui";
import { type BookingRequest } from "../../lib/data/booking-requests/requests";
import { inquiryTerminalState } from "@event-management/contracts/booking-requests";
import { type BookingQuotation } from "@event-management/contracts/quotations";
import { getQuotations } from "../../lib/data/quotations/quotations";
import {
  formatBudget,
  formatQuotationMoney,
} from "../../lib/utils/formatting/money";
import type { ConversationPreparationState } from "./use-conversation-preparation";
import {
  bookingDate,
  BookingStatusBadge,
} from "../booking-requests/BookingRequestDisplay";
import { CatalogPhoto } from "../booking-requests/BookingOverview";
import { customerBookingRequestPath } from "../../lib/navigation/workspace-navigation";
import { ConversationEventPreparation } from "./ConversationEventPreparation";
import { CustomerDayPlanning } from "../booking-requests/CustomerDayPlanning";
import {
  CHECKOUT_CLOSED_MESSAGE,
  CHECKOUT_ENDED_MESSAGE,
  getQuotationPaymentState,
  quotationCheckoutHoldCopy,
  quotationPaymentConfirmed,
  useQuotationDeadline,
} from "../quotations/use-quotation-deadline";

import { localInput } from "../../lib/utils/event-days/event-day-time";
import {
  formatClockTime,
  formatEnPhDate,
} from "../../lib/utils/formatting/dates";

type NextStep = { title: string; text: string; quote?: boolean };

function nextStep(
  booking: BookingRequest,
  reviewableOffer: BookingQuotation | null,
  prep: ConversationPreparationState,
): NextStep | null {
  const terminal = inquiryTerminalState(booking);

  if (terminal && terminal !== "confirmed") return null;

  if (reviewableOffer)
    return {
      title: "Review your quotation",
      text: `${formatQuotationMoney(reviewableOffer.totalAmountMinor)}${reviewableOffer.days.length > 1 ? " for all event days" : ""}`,
      quote: true,
    };

  if (booking.status === "needs_details")
    return {
      title: "Reply with more details",
      text: "The organizer needs more information. Reply in this chat.",
    };

  if (prep.status !== "loaded" || !prep.data) return null;

  const required = prep.data.requirements.filter(
    (item) => item.isRequired && !item.received,
  );

  if (!required.length) return null;

  const item = required[0];
  const due = item.dueAt
    ? `Due ${new Intl.DateTimeFormat("en-US", { timeZone: prep.data.timeZone, month: "short", day: "numeric", year: "numeric" }).format(new Date(item.dueAt))}. `
    : "";

  return {
    title: `${item.requirement} needed`,
    text: `${due}Reply in this chat.${required.length > 1 ? ` ${required.length - 1} more in Shared planning.` : ""}`,
  };
}

export function CustomerEventDetails({
  initialDayId,
  onSelectedDayChange,
  booking,
  preparation,
  onViewQuotation,
  onSaved,
  onPaymentConfirmed,
  onBusyChange,
  onEditingChange,
}: {
  booking: BookingRequest;
  initialDayId?: string;
  preparation: { state: ConversationPreparationState; onRetry: () => void };
  onSelectedDayChange?: (id: string) => void;
  onViewQuotation: () => void;
  onSaved: (booking: BookingRequest) => void;
  onPaymentConfirmed?: () => void;
  onBusyChange?: (busy: boolean) => void;
  onEditingChange?: (editing: boolean) => void;
}) {
  const [quote, setQuote] = useState<
    | { status: "loading" | "failed"; offer: null }
    | { status: "loaded"; offer: BookingQuotation | null }
  >({ status: "loading", offer: null });
  const [attempt, setAttempt] = useState(0);
  const panelRef = useRef<HTMLDivElement>(null);
  const holdDescriptionId = useId();
  const refreshedCheckoutEndsRef = useRef(new Set<string>());
  const paymentConfirmedRef = useRef<string | null>(null);
  useEffect(() => {
    let active = true;
    setQuote({ status: "loading", offer: null });
    void getQuotations(booking.id, false)
      .then((result) => {
        if (
          result.bookingRequestId !== booking.id ||
          result.quotations.some((q) => q.bookingRequestId !== booking.id) ||
          (result.currentOffer &&
            result.currentOffer.bookingRequestId !== booking.id)
        )
          throw new Error("Mismatched quotation");

        if (active) setQuote({ status: "loaded", offer: result.currentOffer });
      })
      .catch(() => {
        if (active) setQuote({ status: "failed", offer: null });
      });

    return () => {
      active = false;
    };
  }, [booking.id, attempt]);
  const offer = quote.offer;
  const { now } = useQuotationDeadline(offer);
  const paymentState = offer
    ? getQuotationPaymentState(offer, now, false)
    : null;
  const expiry = paymentState?.expiry ?? null;

  useEffect(() => {
    if (!offer || !onPaymentConfirmed || !quotationPaymentConfirmed(offer))
      return;

    const key = `${offer.id}:${offer.version}`;

    if (paymentConfirmedRef.current === key) return;

    paymentConfirmedRef.current = key;
    onPaymentConfirmed();
  }, [offer, onPaymentConfirmed]);

  const reviewableOffer =
    offer?.status === "sent" &&
    offer.canRespond &&
    (expiry === null || expiry > now)
      ? offer
      : null;
  const accepted =
    !!offer &&
    offer.status === "sent" &&
    offer.customerResponse === "accepted" &&
    !offer.withdrawnAt;
  const expired = paymentState?.expired ?? false;
  const paymentPending = accepted && offer.payment?.pendingCheckout;
  const venueUnavailableMessage = paymentState?.venueUnavailableMessage ?? null;
  const canContinueCheckout = paymentState?.canContinueCheckout ?? false;
  const showCheckoutEnded = paymentState?.showCheckoutEnded ?? false;
  const awaitingDeposit =
    !!paymentState && accepted && paymentState.canStartPayment;
  const showCheckoutNotice = accepted && !!paymentState?.showCheckoutNotice;
  const holdCopy =
    offer && canContinueCheckout
      ? quotationCheckoutHoldCopy(
          offer,
          paymentState?.checkoutRemainingMs ?? 0,
          booking.timeZone,
        )
      : null;

  useEffect(() => {
    if (!showCheckoutEnded || !offer?.payment?.checkoutEndsAt) return;

    const key = `${offer.id}:${offer.payment.checkoutEndsAt}`;

    if (refreshedCheckoutEndsRef.current.has(key)) return;

    refreshedCheckoutEndsRef.current.add(key);
    setAttempt((v) => v + 1);
  }, [showCheckoutEnded, offer?.id, offer?.payment?.checkoutEndsAt]);

  const step =
    quote.status === "loading"
      ? null
      : venueUnavailableMessage
        ? null
        : showCheckoutEnded
          ? {
              title: "Checkout ended",
              text: CHECKOUT_ENDED_MESSAGE,
              quote: true,
            }
          : canContinueCheckout
            ? {
                title: "Down payment due",
                text: "Open the quotation to continue your payment.",
                quote: true,
              }
            : expired
              ? {
                  title: "Quotation expired",
                  text: "Ask the organizer for a new quotation.",
                  quote: true,
                }
              : awaitingDeposit
                ? {
                    title: "Down payment due",
                    text: "Open the quotation to pay your down payment.",
                    quote: true,
                  }
                : paymentPending
                  ? {
                      title: "Payment in progress",
                      text: "Open the quotation to check your down payment.",
                      quote: true,
                    }
                  : showCheckoutNotice
                    ? {
                        title: "Payment window closed",
                        text: CHECKOUT_CLOSED_MESSAGE,
                        quote: true,
                      }
                    : nextStep(booking, reviewableOffer, preparation.state);
  const showWaiting =
    !awaitingDeposit &&
    !canContinueCheckout &&
    !showCheckoutEnded &&
    !venueUnavailableMessage &&
    !step &&
    preparation.state.status !== "loading" &&
    accepted &&
    (offer.canWithdraw ||
      (offer.payment?.required && offer.payment.dueMinor === 0)) &&
    !inquiryTerminalState(booking);
  const actionLabel = venueUnavailableMessage
    ? "View quotation"
    : showCheckoutEnded
      ? "View quotation"
      : canContinueCheckout
        ? "Continue payment"
        : awaitingDeposit
          ? "Continue to payment"
          : reviewableOffer
            ? "Review quotation"
            : "View quotation";
  const budget = booking.inquiryDetails.budget?.trim();
  const note = booking.inquiryDetails.notes?.trim();

  const days = [...booking.eventDays].sort((a, b) =>
    a.date.localeCompare(b.date),
  );

  const first = days[0];

  return (
    <div className="customer-event-details" ref={panelRef} tabIndex={-1}>
      <div className="event-scroll">
        <div className="event-sheet">
          {quote.status === "failed" && (
            <div role="alert" className="conversation-context-error">
              <p>Unable to load quotation.</p>
              <Button
                variant="secondary"
                onClick={() => {
                  panelRef.current?.focus({ preventScroll: true });
                  setAttempt((v) => v + 1);
                }}
              >
                Try again
              </Button>
            </div>
          )}

          <figure className="customer-event-cover">
            {first?.packageId && (
              <CatalogPhoto
                key={first.packageId}
                id={first.packageId}
                kind="package"
                cover
              />
            )}
            {accepted && !inquiryTerminalState(booking) ? (
              <Badge tone="success">Quotation accepted</Badge>
            ) : (
              <BookingStatusBadge
                status={booking.status}
                milestone={booking.salesMilestone}
                eventDays={days}
              />
            )}
            <figcaption>
              <h3>{booking.eventType}</h3>
              {first && (
                <div>
                  <span>
                    <Icon name="calendar" size={16} />
                    {bookingDate(first.date)}
                  </span>
                  {days.length > 1 ? (
                    <span>{days.length} days</span>
                  ) : (
                    <>
                      {first.startsAt && (
                        <span>
                          <Icon name="clock" size={16} />
                          {formatClockTime(
                            localInput(first.startsAt, booking.timeZone).slice(
                              11,
                            ),
                          )}
                        </span>
                      )}
                      {first.guestCount != null && (
                        <span>
                          <Icon name="users" size={16} />
                          {first.guestCount.toLocaleString("en-PH")} guests
                        </span>
                      )}
                    </>
                  )}
                </div>
              )}
            </figcaption>
          </figure>
          {venueUnavailableMessage && (
            <p role="alert" className="quotation-venue-unavailable-alert">
              {venueUnavailableMessage}
            </p>
          )}
          {step && (
            <div className="customer-event-next">
              <small>Your next step</small>
              <strong>{step.title}</strong>
              <p>{step.text}</p>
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
              {step.quote && (
                <Button
                  variant="secondary"
                  aria-describedby={holdCopy ? holdDescriptionId : undefined}
                  onClick={onViewQuotation}
                >
                  {actionLabel}
                </Button>
              )}
            </div>
          )}
          {showWaiting && (
            <p className="customer-event-wait">
              Waiting for the organizer to confirm your booking.
            </p>
          )}

          <CustomerDayPlanning
            booking={booking}
            initialDayId={initialDayId}
            onSelectedDayChange={onSelectedDayChange}
            onBusyChange={onBusyChange}
            onEditingChange={onEditingChange}
            onSaved={(updated) => {
              onSaved(updated);
              setAttempt((value) => value + 1);
            }}
          />
          {note && (
            <section className="customer-event-note">
              <h3>Your note</h3>
              <p>{note}</p>
            </section>
          )}
          <details className="customer-event-budget">
            <summary>
              <Icon name="chevron" size={16} />
              Request information
              {booking.submittedAt && (
                <span>
                  {formatEnPhDate(
                    new Date(booking.submittedAt),
                    booking.timeZone,
                  )}
                </span>
              )}
            </summary>
            {booking.inquiryDetails.contact?.name && (
              <p>Submitted by: {booking.inquiryDetails.contact.name}</p>
            )}
            {booking.organizerName && <p>Organizer: {booking.organizerName}</p>}
            {budget && <p>Your budget: {formatBudget(budget)}</p>}
            <ActionLink href={customerBookingRequestPath(booking.id)}>
              View full details in My Events
            </ActionLink>
          </details>
          <ConversationEventPreparation {...preparation} />
        </div>
      </div>
      {offer && (
        <footer className="event-actions">
          <div>
            {accepted || reviewableOffer ? (
              <>
                <span>{accepted ? "Agreed total" : "Quotation total"}</span>
                <strong>{formatQuotationMoney(offer.totalAmountMinor)}</strong>
              </>
            ) : (
              "Quotation version " + offer.version
            )}
          </div>
          <Button
            aria-describedby={holdCopy ? holdDescriptionId : undefined}
            onClick={onViewQuotation}
          >
            {actionLabel}
            <Icon name="arrow" size={16} />
          </Button>
        </footer>
      )}
    </div>
  );
}
