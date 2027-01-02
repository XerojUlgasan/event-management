import "../../styles/booking-requests/event-drawer.css";
import {
  Button,
  FormField,
  Icon,
  NativeDialog,
  Select,
  Tabs,
} from "@event-management/ui";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  getMyBookingRequest,
  type BookingRequest,
} from "../../lib/data/booking-requests/requests";
import type { BookingQuotation } from "@event-management/contracts/quotations";
import { getLatestSentQuotation } from "../../lib/services/quotations/latest-sent-quotation";
import { Quotations } from "../quotations/Quotations";
import {
  quotationPaymentConfirmed,
  quotationVenueUnavailableMessage,
} from "../quotations/use-quotation-deadline";
import { CustomerDayPlanning } from "./CustomerDayPlanning";
import { BookingPackage } from "./BookingPackage";
import { formatBudget } from "../../lib/utils/formatting/money";
import {
  CurrentPackage,
  bookingDate,
  bookingDateTime,
  bookingRequestLabel,
  BookingStatusBadge,
} from "./BookingRequestDisplay";

const sections = [
  { value: "overview", label: "Overview" },
  { value: "package", label: "Package" },
  { value: "quotation", label: "Quotation" },
].map((section) => ({
  ...section,
  id: `booking-details-tab-${section.value}`,
  panelId: `booking-details-panel-${section.value}`,
}));

export function BookingDetails({
  item,
  initialSection = "overview",
  initialDayId,
  onClose,
  onRestoreFocus,
  onOpenChat,
  onSaved,
  requestActions,
  onRequestsChanged,
}: {
  item: BookingRequest;
  initialSection?: "overview" | "quotation";
  initialDayId?: string;
  onClose: () => void;
  onRestoreFocus: () => void;
  onOpenChat?: (bookingId: string) => void;
  onSaved: (item: BookingRequest) => void;
  requestActions: ReactNode;
  onRequestsChanged?: () => void;
}) {
  const [pageTab, setPageTab] = useState<string>(initialSection);
  const [planningBusy, setPlanningBusy] = useState(false);
  const [planningEditing, setPlanningEditing] = useState(false);
  const planningLocked = planningBusy || planningEditing;

  const [selectedDayId, setSelectedDayId] = useState(
    () =>
      initialDayId ??
      [...item.eventDays].sort((a, b) => a.date.localeCompare(b.date))[0]?.id ??
      "",
  );

  const selectedDay =
    item.eventDays.find((day) => day.id === selectedDayId) ??
    [...item.eventDays].sort((a, b) => a.date.localeCompare(b.date))[0];

  const [quoteState, setQuoteState] = useState<
    "loading" | "available" | "missing" | "unavailable"
  >("loading");
  const [quoteOffer, setQuoteOffer] = useState<BookingQuotation | null>(null);
  const paymentReloadedRef = useRef(false);
  const savedRef = useRef(onSaved);
  const dialog = useRef<HTMLDialogElement>(null);
  const quotationPanel = useRef<HTMLDivElement>(null);
  const focusQuotation = useRef(initialSection === "quotation");

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();

    return () => {
      element?.close();
      onRestoreFocus();
    };
  }, [onRestoreFocus]);

  useEffect(() => {
    savedRef.current = onSaved;
  });

  useEffect(() => {
    let active = true;

    if (!selectedDay) {
      setQuoteState("missing");
      setQuoteOffer(null);

      return;
    }

    setQuoteState("loading");
    setQuoteOffer(null);
    void getLatestSentQuotation(item.id, false).then(
      (quote) => {
        if (!active) return;

        setQuoteState(quote ? "available" : "missing");
        setQuoteOffer(quote);

        if (quote && quotationPaymentConfirmed(quote)) reloadConfirmedBooking();
      },
      () => {
        if (active) setQuoteState("unavailable");
      },
    );

    return () => {
      active = false;
    };
  }, [item.id, selectedDay?.id]);

  useEffect(() => {
    if (pageTab === "quotation" && focusQuotation.current) {
      quotationPanel.current?.focus();
      focusQuotation.current = false;
    }
  }, [pageTab]);

  function reloadConfirmedBooking() {
    if (paymentReloadedRef.current) return;

    paymentReloadedRef.current = true;
    void getMyBookingRequest(item.id)
      .then(({ bookingRequest }) => savedRef.current(bookingRequest))
      .catch(() => undefined);
  }

  const venueUnavailableMinor = quoteOffer?.payment?.venueUnavailableMinor ?? 0;
  const venueUnavailableMessage =
    venueUnavailableMinor > 0
      ? quotationVenueUnavailableMessage(venueUnavailableMinor, false)
      : null;

  const section = sections.find(({ value }) => value === pageTab)!;

  const details = item.inquiryDetails;
  const { name: contactName, phoneNumber } = details.contact;

  return createPortal(
    <NativeDialog
      ref={dialog}
      className="modal-backdrop booking-details-dialog"
      aria-labelledby="booking-details-title"
      onCancel={(event) => {
        event.preventDefault();

        if (!planningLocked) onClose();
      }}
    >
      <div className="modal inquiry-drawer">
        <Button
          variant="plain"
          icon="close"
          className="modal-close"
          aria-label="Close request details"
          disabled={planningLocked}
          onClick={onClose}
        />
        <h2 id="booking-details-title" className="drawer-title">
          {bookingRequestLabel(item.eventType, null)}
        </h2>
        <div className="event-drawer-context">
          <span>{item.organizerName || "Organizer unavailable"}</span>
          <BookingStatusBadge
            status={item.status}
            milestone={item.salesMilestone}
            eventDays={item.eventDays}
          />
        </div>
        <Tabs
          role="tablist"
          variant="underline"
          className="event-drawer-tabs"
          active={pageTab}
          onChange={setPageTab}
          aria-label="Booking sections"
          items={sections.map((section) => ({
            ...section,
            disabled: planningLocked,
          }))}
        />
        {pageTab === "package" && item.eventDays.length > 0 && (
          <FormField label="Event day">
            {(props) => (
              <Select
                {...props}
                value={selectedDay?.id ?? ""}
                onChange={(event) => setSelectedDayId(event.target.value)}
              >
                {[...item.eventDays]
                  .sort((a, b) => a.date.localeCompare(b.date))
                  .map((day) => (
                    <option key={day.id} value={day.id}>
                      {bookingDate(day.date)}
                    </option>
                  ))}
              </Select>
            )}
          </FormField>
        )}
        <div
          key={section.value}
          ref={pageTab === "quotation" ? quotationPanel : undefined}
          id={section.panelId}
          role="tabpanel"
          tabIndex={0}
          aria-labelledby={section.id}
          className={`event-drawer-panel${pageTab === "quotation" ? " booking-details-quotation-panel" : ""}`}
        >
          {pageTab === "overview" && (
            <>
              {venueUnavailableMessage && (
                <p role="alert" className="quotation-venue-unavailable-alert">
                  {venueUnavailableMessage}
                </p>
              )}
              <div className="booking-details-next">
                {quoteState === "loading" ? (
                  <p role="status">Checking for a quotation…</p>
                ) : quoteState === "available" ? (
                  <Button
                    disabled={planningLocked}
                    onClick={() => {
                      focusQuotation.current = true;
                      setPageTab("quotation");
                    }}
                  >
                    View quotation
                  </Button>
                ) : (
                  <>
                    {quoteState === "missing" && <p>No quotation yet</p>}
                    {quoteState === "unavailable" && (
                      <p>Unable to check for a quotation</p>
                    )}
                  </>
                )}
                {onOpenChat && (
                  <Button
                    variant="secondary"
                    icon="message"
                    disabled={planningLocked}
                    onClick={() => onOpenChat(item.id)}
                  >
                    Open chat
                  </Button>
                )}
              </div>
              <CustomerDayPlanning
                booking={item}
                initialDayId={selectedDayId}
                onSelectedDayChange={setSelectedDayId}
                onSaved={onSaved}
                onRequestsChanged={onRequestsChanged}
                onBusyChange={setPlanningBusy}
                onEditingChange={setPlanningEditing}
              />
              <CurrentPackage booking={item} />
              {item.inquiryDetails.budget?.trim() && (
                <dl className="booking-overview-facts">
                  <div>
                    <dt>
                      <Icon name="bank" size={18} /> Budget
                    </dt>
                    <dd>{formatBudget(item.inquiryDetails.budget.trim())}</dd>
                  </div>
                </dl>
              )}
              <div className="booking-details-more">
                <details className="inquiry-brief-details">
                  <summary>
                    <Icon name="clipboard" size={17} /> Request details{" "}
                    <Icon name="chevron" size={16} />
                  </summary>
                  <h3>Contact information</h3>
                  {contactName || phoneNumber ? (
                    <dl>
                      {contactName && (
                        <Detail label="Contact person">{contactName}</Detail>
                      )}
                      {phoneNumber && (
                        <Detail label="Phone number">{phoneNumber}</Detail>
                      )}
                    </dl>
                  ) : (
                    <p>Contact information unavailable.</p>
                  )}
                  <h3>Intake answers</h3>
                  <div className="booking-details-intake">
                    <dl>
                      <Detail label="Special requests">
                        {details.notes || "None"}
                      </Detail>
                    </dl>
                  </div>
                </details>
              </div>
              <p className="booking-details-record">
                Submitted {bookingDateTime(item.submittedAt, item.timeZone)}
              </p>
              <fieldset
                disabled={planningLocked}
                style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}
              >
                {requestActions}
              </fieldset>
            </>
          )}
          {pageTab === "package" && selectedDay && (
            <BookingPackage
              id={item.id}
              eventDayId={selectedDay.id}
              admin={false}
            />
          )}
          {pageTab === "quotation" && selectedDay && (
            <Quotations
              bookingId={item.id}
              days={item.eventDays}
              timeZone={item.timeZone}
              admin={false}
              onPaymentConfirmed={reloadConfirmedBooking}
            />
          )}
        </div>
      </div>
    </NativeDialog>,
    document.body,
  );
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}
