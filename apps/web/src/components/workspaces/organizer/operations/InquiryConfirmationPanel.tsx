import { useId } from "react";
import {
  dailyCapacityWarning,
  overLimitAdvisories,
} from "@event-management/contracts/daily-capacity";
import {
  ActionLink,
  Badge,
  Button,
  Input,
  PriceSummaryCard,
} from "@event-management/ui";
import { bookingDate } from "../../../booking-requests/BookingRequestDisplay";
import { QuotationDayRow } from "../../../quotations/QuotationDayRow";
import { formatEnPh } from "../../../../lib/utils/formatting/dates";
import { formatQuotationMoney } from "../../../../lib/utils/formatting/money";
import type { useBookingConfirmation } from "./use-booking-confirmation";
import "../../../../styles/workspaces/organizer/inquiry-confirmation.css";
import "../../../../styles/quotations/booking-summary.css";
import { useWriteAccess } from "../subscription/write-access";

export default function InquiryConfirmationPanel({
  confirmation,
  customerName,
  terminal,
  preparationHref,
  onOpenPlanning,
  onOpenQuotes,
}: {
  confirmation: ReturnType<typeof useBookingConfirmation>;
  customerName?: string;
  terminal?: "cancelled" | "declined" | "closed" | "confirmed" | null;
  preparationHref?: string;
  onOpenPlanning: (dayId?: string) => void;
  onOpenQuotes: () => void;
}) {
  const lineId = useId();
  const { manageBlocked } = useWriteAccess();
  const {
    data,
    loading,
    error,
    pending,
    acknowledged,
    setAcknowledged,
    retry,
    confirm,
  } = confirmation;
  const advisories = data?.dailyCapacity ?? [];
  const overAdvisories = overLimitAdvisories(advisories);
  const booked = data?.confirmed && data.readOnly ? data.confirmed : null;
  const closed =
    terminal === "cancelled" ||
    terminal === "declined" ||
    terminal === "closed";
  const quotation = booked?.quotation ?? data?.currentQuotation;
  const accepted = quotation?.customerResponse === "accepted";

  const shortDate = (value: string) =>
    formatEnPh(new Date(value), {
      timeZone: data?.timeZone,
      month: "short",
      day: "numeric",
    });

  return (
    <section className="inquiry-confirmation" aria-label="Booking confirmation">
      {loading && <p role="status">Loading confirmation…</p>}
      {error && (
        <div role="alert">
          <p>{error}</p>
          <Button variant="secondary" disabled={loading} onClick={retry}>
            Retry
          </Button>
        </div>
      )}
      {!loading && data && (
        <div className="booking-summary-layout">
          <div className="booking-confirmation-main">
            <header>
              <div className="booking-confirmation-heading">
                <h2>
                  {closed
                    ? `Booking ${terminal}`
                    : booked
                      ? "Booking confirmed"
                      : data.canConfirm
                        ? "Ready to confirm"
                        : "Not ready to confirm"}
                </h2>
                {accepted && <Badge tone="success">Customer accepted</Badge>}
              </div>
              {booked ? (
                <p>
                  {closed ? "Previously confirmed" : "Confirmed"}{" "}
                  {shortDate(booked.confirmedAt)} · Version{" "}
                  {booked.quotation.version}
                </p>
              ) : data.canConfirm && quotation ? (
                <p>
                  {customerName || "The customer"} accepted version{" "}
                  {quotation.version}
                  {quotation.respondedAt &&
                    ` on ${shortDate(quotation.respondedAt)}`}
                  . Confirming schedules{" "}
                  {quotation.days.length === 1
                    ? "the event day"
                    : quotation.days.length === 2
                      ? "both days"
                      : `all ${quotation.days.length} days`}
                  .
                </p>
              ) : null}
            </header>
            {!booked && data.blockers.length > 0 && (
              <ul className="booking-confirmation-blockers quotation-day-list">
                {data.blockers.map((blocker, index) => {
                  const planning =
                    blocker.kind === "planning" || blocker.kind === "day";

                  return (
                    <li key={`${blocker.kind}:${blocker.eventDayId}:${index}`}>
                      <span>{blocker.message}</span>
                      <Button
                        variant="secondary"
                        size="small"
                        onClick={() => {
                          if (planning)
                            onOpenPlanning(blocker.eventDayId ?? undefined);
                          else onOpenQuotes();
                        }}
                      >
                        {planning ? "Open Planning" : "Open Quotes"}
                      </Button>
                    </li>
                  );
                })}
              </ul>
            )}
            {!booked &&
              advisories.map((advisory) => (
                <div
                  key={advisory.acknowledgement}
                  role={overAdvisories.includes(advisory) ? "alert" : "status"}
                  className={
                    overAdvisories.includes(advisory)
                      ? "booking-confirmation-capacity booking-confirmation-capacity-warning"
                      : "booking-confirmation-capacity"
                  }
                >
                  <p>
                    {advisory.venueName ?? "Venue"} on{" "}
                    {bookingDate(advisory.date)}: {advisory.count} of{" "}
                    {advisory.limit} booked
                    {advisory.projectedCount > advisory.count &&
                      ` · confirming brings it to ${advisory.projectedCount}`}
                    .
                  </p>
                  {overAdvisories.includes(advisory) && (
                    <p>{dailyCapacityWarning(advisory)}</p>
                  )}
                </div>
              ))}
            {!booked && overAdvisories.length > 0 && (
              <label className="booking-confirmation-ack">
                <Input
                  variant="plain"
                  type="checkbox"
                  checked={acknowledged}
                  onChange={(event) => setAcknowledged(event.target.checked)}
                />
                <span>
                  I reviewed the daily booking limit warning and want to confirm
                  anyway.
                </span>
              </label>
            )}
            {quotation && (
              <ul className="booking-confirmation-days quotation-day-list">
                {quotation.days.map((day) => (
                  <li className="quotation-day-row" key={day.id}>
                    <QuotationDayRow day={day} timeZone={data.timeZone} />
                  </li>
                ))}
              </ul>
            )}
            {booked && booked.tasks.length > 0 && (
              <section>
                <h3>Tasks</h3>
                <ul>
                  {booked.tasks.map((task, index) => (
                    <li key={`${task.action}:${index}`}>
                      {task.action}
                      {task.dueOn && ` · ${bookingDate(task.dueOn)}`}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {booked && preparationHref && (
              <ActionLink href={preparationHref}>Open preparation</ActionLink>
            )}
          </div>
          {quotation && (
            <PriceSummaryCard
              title={`Booking total · ${quotation.days.length} ${quotation.days.length === 1 ? "day" : "days"}`}
              className="booking-side-summary"
              items={[
                {
                  id: "payment",
                  label: booked ? "Down payment" : "Down payment due",
                  value:
                    quotation.downPaymentMinor === null
                      ? "None required"
                      : formatQuotationMoney(quotation.downPaymentMinor),
                },
              ]}
              action={
                !booked &&
                !closed && (
                  <>
                    <Button
                      disabled={
                        !data.canConfirm ||
                        !!manageBlocked ||
                        (overAdvisories.length > 0 && !acknowledged)
                      }
                      aria-describedby={manageBlocked ? lineId : undefined}
                      pending={pending}
                      onClick={() => void confirm()}
                    >
                      Confirm booking
                    </Button>
                    {manageBlocked && <p id={lineId}>{manageBlocked}</p>}
                    <p className="planning-muted">
                      {quotation.downPaymentMinor
                        ? "Check that you received the down payment first. "
                        : ""}
                      The customer can’t withdraw after this.
                    </p>
                  </>
                )
              }
            >
              <strong className="booking-summary-total">
                {formatQuotationMoney(quotation.totalAmountMinor)}
              </strong>
            </PriceSummaryCard>
          )}
        </div>
      )}
    </section>
  );
}
