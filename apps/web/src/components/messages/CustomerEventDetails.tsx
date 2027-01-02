import { useEffect, useState, useRef } from "react";
import { Button, Badge, Icon, ActionLink } from "@event-management/ui";
import { type BookingRequest } from "../../lib/data/booking-requests/requests";
import { inquiryTerminalState } from "@event-management/contracts/booking-requests";
import {
  quotationHasExpired,
  type BookingQuotation,
} from "@event-management/contracts/quotations";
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
  onBusyChange,
  onEditingChange,
}: {
  booking: BookingRequest;
  initialDayId?: string;
  preparation: { state: ConversationPreparationState; onRetry: () => void };
  onSelectedDayChange?: (id: string) => void;
  onViewQuotation: () => void;
  onSaved: (booking: BookingRequest) => void;
  onBusyChange?: (busy: boolean) => void;
  onEditingChange?: (editing: boolean) => void;
}) {
  const [quote, setQuote] = useState<
    | { status: "loading" | "failed"; offer: null }
    | { status: "loaded"; offer: BookingQuotation | null }
  >({ status: "loading", offer: null });
  const [attempt, setAttempt] = useState(0);
  const panelRef = useRef<HTMLDivElement>(null);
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
  const { now, expiry, checkoutClosing } = useQuotationDeadline(
    offer?.expiresAt,
  );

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
  const expired = !!offer && quotationHasExpired(offer, now);
  const paymentPending = accepted && offer.payment?.pendingCheckout;
  const awaitingDeposit =
    accepted &&
    !checkoutClosing &&
    (expiry === null || expiry > now) &&
    offer.payment?.canPay;
  const showCheckoutNotice =
    accepted &&
    checkoutClosing &&
    offer.payment?.required &&
    offer.payment.dueMinor > 0 &&
    (offer.canWithdraw || offer.payment.canPay);
  const step =
    quote.status === "loading"
      ? null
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
    !step &&
    preparation.state.status !== "loading" &&
    accepted &&
    (offer.canWithdraw ||
      (offer.payment?.required && offer.payment.dueMinor === 0)) &&
    !inquiryTerminalState(booking);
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
          {step && (
            <div className="customer-event-next">
              <small>Your next step</small>
              <strong>{step.title}</strong>
              <p>{step.text}</p>
              {step.quote && (
                <Button variant="secondary" onClick={onViewQuotation}>
                  {awaitingDeposit
                    ? "Continue to payment"
                    : reviewableOffer
                      ? "Review quotation"
                      : "View quotation"}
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
          <Button onClick={onViewQuotation}>
            {awaitingDeposit
              ? "Continue to payment"
              : reviewableOffer
                ? "Review quotation"
                : "View quotation"}
            <Icon name="arrow" size={16} />
          </Button>
        </footer>
      )}
    </div>
  );
}
