import { useEffect, useState, useRef } from "react";
import { Button, Badge, Icon, ActionLink, Select } from "@event-management/ui";
import { type BookingRequest } from "../../lib/data/booking-requests/requests";
import { inquiryTerminalState } from "@event-management/contracts/booking-requests";
import type { BookingQuotation } from "@event-management/contracts/quotations";
import { getQuotations } from "../../lib/data/quotations/quotations";
import {
  formatBudget,
  formatQuotationMoney,
} from "../../lib/utils/formatting/money";
import type { ConversationPreparationState } from "./use-conversation-preparation";
import {
  bookingDate,
  BookingStatusBadge,
  BookingEventDate,
  bookingEventDayTime,
  bookingEventDayStatusLabels,
  eventDayTones,
} from "../booking-requests/BookingRequestDisplay";
import {
  BookingDayServices,
  CatalogPhoto,
  bookingDayGuestSummary,
  bookingDayVenueSummary,
} from "../booking-requests/BookingOverview";
import { BookingPackage } from "../booking-requests/BookingPackage";
import { VenueLocationSummary } from "../catalog/VenueLocationSummary";
import { customerBookingRequestPath } from "../../lib/navigation/workspace-navigation";
import { ConversationEventPreparation } from "./ConversationEventPreparation";
import { VenueArrangementSummary } from "../booking-requests/VenueArrangementFields";
import { useCustomerDayChangeEditor } from "../booking-requests/CustomerDayChangeEditor";
import { ChangeRequestDetails } from "../booking-requests/CustomerEventTimeline";
import {
  listMyChangeRequests,
  type DayChangeRequest,
} from "../../lib/data/booking-requests/change-requests";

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
  packageDayId,
  onViewPackage,
  booking,
  preparation,
  onViewQuotation,
  onSaved,
}: {
  booking: BookingRequest;
  preparation: { state: ConversationPreparationState; onRetry: () => void };
  packageDayId?: string;
  onViewPackage: (id: string) => void;
  onViewQuotation: () => void;
  onSaved: (booking: BookingRequest) => void;
}) {
  const [quote, setQuote] = useState<
    | { status: "loading" | "failed"; offer: null }
    | { status: "loaded"; offer: BookingQuotation | null }
  >({ status: "loading", offer: null });
  const [attempt, setAttempt] = useState(0);
  const [requests, setRequests] = useState<DayChangeRequest[]>([]);
  const [requestsLoaded, setRequestsLoaded] = useState(false);
  const [requestAttempt, setRequestAttempt] = useState(0);
  const [requestError, setRequestError] = useState(false);
  const [selectedRequest, setSelectedRequest] =
    useState<DayChangeRequest | null>(null);

  const { openEditor, dialog: dayChangeDialog } = useCustomerDayChangeEditor({
    onSaved: (updated) => {
      onSaved(updated);
      setAttempt((value) => value + 1);
    },
    onRequest: (request) =>
      setRequests((rows) => [
        ...rows.filter((row) => row.id !== request.id),
        request,
      ]),
    onRefresh: () => setRequestAttempt((value) => value + 1),
  });

  useEffect(() => {
    let active = true;
    setRequestsLoaded(false);
    listMyChangeRequests().then(
      (rows) => {
        if (active) {
          setRequests(rows);
          setRequestsLoaded(true);
          setRequestError(false);
        }
      },
      () => {
        if (active) setRequestError(true);
      },
    );

    return () => {
      active = false;
    };
  }, [booking.id, requestAttempt]);
  const [now, setNow] = useState(Date.now);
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
  const expiry = offer?.expiresAt ? Date.parse(offer.expiresAt) : null;

  useEffect(() => {
    if (expiry === null || expiry <= now) return;

    const delay = Math.min(Math.max(expiry - Date.now() + 1, 1), 2_147_483_647);

    const timer = setTimeout(() => setNow(Date.now()), delay);

    return () => clearTimeout(timer);
  }, [expiry, now]);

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
  const expired =
    !!offer &&
    offer.status === "sent" &&
    expiry !== null &&
    expiry <= now &&
    (!offer.customerResponse ||
      (accepted && !!offer.payment?.required && offer.payment.dueMinor > 0));
  const awaitingDeposit =
    accepted && !expired && offer.status === "sent" && offer.payment?.canPay;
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
          : nextStep(booking, reviewableOffer, preparation.state);
  const showWaiting =
    !awaitingDeposit &&
    !step &&
    preparation.state.status !== "loading" &&
    accepted &&
    offer.canWithdraw &&
    !inquiryTerminalState(booking);
  const budget = booking.inquiryDetails.budget?.trim();
  const note = booking.inquiryDetails.notes?.trim();

  const days = [...booking.eventDays].sort((a, b) =>
    a.date.localeCompare(b.date),
  );

  const first = days[0];

  const packageDay = days.find((day) => day.id === packageDayId);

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

          {packageDay ? (
            <>
              {days.length > 1 ? (
                <Select
                  aria-label="Event day"
                  value={packageDay.id}
                  onChange={(event) => onViewPackage(event.target.value)}
                >
                  {days.map(({ id, date }, index) => (
                    <option key={id} value={id}>
                      Day {index + 1} · {bookingDate(date)}
                    </option>
                  ))}
                </Select>
              ) : (
                <BookingEventDate date={packageDay.date}>
                  <p>
                    {bookingEventDayTime(packageDay, booking.timeZone)}
                    {packageDay.guestCount != null &&
                      " · " + bookingDayGuestSummary(packageDay) + " guests"}
                  </p>
                </BookingEventDate>
              )}
              <BookingPackage
                key={packageDay.id}
                id={booking.id}
                eventDayId={packageDay.id}
                admin={false}
                editable={false}
                presentation="conversation"
                afterOverview={
                  packageDay.services.length > 0 && (
                    <BookingDayServices
                      day={packageDay}
                      showPackage={false}
                      quotedServices={
                        offer?.status === "sent"
                          ? offer.days.find(
                              (d) => d.eventDayId === packageDay.id,
                            )?.items
                          : undefined
                      }
                    />
                  )
                }
              />
            </>
          ) : (
            <>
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
                                localInput(
                                  first.startsAt,
                                  booking.timeZone,
                                ).slice(11),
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

              {days.length > 0 && (
                <h3 className="event-section-title">
                  {days.length === 1 ? "Event day" : "Event days"}
                </h3>
              )}
              {requestError && (
                <p role="alert">
                  Unable to load change requests.{" "}
                  <Button
                    variant="link"
                    onClick={() => setRequestAttempt((value) => value + 1)}
                  >
                    Try again
                  </Button>
                </p>
              )}
              {days.map((day) => {
                const replacement = days.find(
                  (d) => d.id === day.replacementEventDayId,
                );

                const pending = requests.find(
                  (request) =>
                    request.eventDayId === day.id &&
                    request.status === "pending",
                );

                const terminal = inquiryTerminalState(booking);
                const canEdit =
                  day.status === "requested"
                    ? !terminal
                    : day.status === "scheduled" &&
                      (!terminal || terminal === "confirmed");

                return (
                  <section className="customer-event-day" key={day.id}>
                    <div className="customer-event-day-heading">
                      <BookingEventDate date={day.date}>
                        {day.startsAt && day.endsAt && (
                          <p>{bookingEventDayTime(day, booking.timeZone)}</p>
                        )}
                      </BookingEventDate>
                      <Badge tone={eventDayTones[day.status]}>
                        {bookingEventDayStatusLabels[day.status]}
                      </Badge>
                    </div>
                    {day.status === "declined" && day.declineReason && (
                      <p>{day.declineReason}</p>
                    )}
                    {replacement && (
                      <p>Replacement date · {bookingDate(replacement.date)}</p>
                    )}
                    {requestsLoaded && pending ? (
                      <Button
                        variant="link"
                        onClick={() => setSelectedRequest(pending)}
                      >
                        View pending request
                      </Button>
                    ) : (
                      (day.status === "requested" || requestsLoaded) &&
                      canEdit && (
                        <Button
                          variant="link"
                          onClick={() => void openEditor(booking, day)}
                        >
                          {day.status === "requested"
                            ? "Edit event day"
                            : "Request a change"}
                        </Button>
                      )
                    )}
                    <dl className="event-plan">
                      <dt>Venue</dt>
                      <dd>
                        {day.venueKind === "customer_provided" ||
                        day.venueKind === "help_requested" ? (
                          <VenueArrangementSummary
                            kind={day.venueKind}
                            customerVenue={day.customerVenue}
                          />
                        ) : (
                          <>
                            {bookingDayVenueSummary(
                              day,
                              "Venue to be arranged",
                            )}
                            {day.venueKind === "separate"
                              ? " · separate venue"
                              : ""}
                            {day.venueKind !== "none" && (
                              <VenueLocationSummary location={day.venueLocation} />
                            )}
                          </>
                        )}
                      </dd>
                      {day.guestCount != null &&
                        (days.length > 1 ||
                          (day.packageMaxGuests != null &&
                            day.guestCount > day.packageMaxGuests)) && (
                          <>
                            <dt>Guests</dt>
                            <dd>{bookingDayGuestSummary(day)}</dd>
                          </>
                        )}
                      {day.setup && (
                        <>
                          <dt>Setup</dt>
                          <dd>{day.setup}</dd>
                        </>
                      )}
                      {day.packageName && (
                        <>
                          <dt>Package</dt>
                          <dd>
                            <Button
                              className="event-item"
                              variant="plain"
                              onClick={() => onViewPackage(day.id)}
                            >
                              {day.packageId && (
                                <CatalogPhoto
                                  id={day.packageId}
                                  kind="package"
                                />
                              )}
                              <span>{day.packageName}</span>
                              <Icon name="chevron" size={16} />
                            </Button>
                            {day.packageAddons
                              ?.filter((a) => a.unit !== "guest")
                              .map((a) => (
                                <p key={a.id}>
                                  {a.label} × {a.quantity}
                                </p>
                              ))}
                          </dd>
                        </>
                      )}
                      {day.services.length > 0 && (
                        <>
                          <dt>Services</dt>
                          <dd>
                            {day.services.map((service, index) => (
                              <div key={index} className="event-item">
                                {service.serviceId && index < 4 && (
                                  <CatalogPhoto
                                    kind="service"
                                    id={service.serviceId}
                                  />
                                )}
                                <span>
                                  {service.name}
                                  {service.requestedHours != null &&
                                    " · " + service.requestedHours + " h"}
                                  {service.requestedPax != null &&
                                    " · " + service.requestedPax + " pax"}
                                  {service.addPriceMinor
                                    ? ` · Package option +${formatQuotationMoney(service.addPriceMinor)}`
                                    : service.included && " · Included"}
                                </span>
                              </div>
                            ))}
                          </dd>
                        </>
                      )}
                    </dl>
                  </section>
                );
              })}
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
                {booking.organizerName && (
                  <p>Organizer: {booking.organizerName}</p>
                )}
                {budget && <p>Your budget: {formatBudget(budget)}</p>}
                <ActionLink href={customerBookingRequestPath(booking.id)}>
                  View full details in My Events
                </ActionLink>
              </details>
              <ConversationEventPreparation {...preparation} />
            </>
          )}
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
      {dayChangeDialog}
      {selectedRequest && (
        <ChangeRequestDetails
          request={selectedRequest}
          onClose={() => setSelectedRequest(null)}
        />
      )}
    </div>
  );
}
