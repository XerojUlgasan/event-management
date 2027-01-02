import { useId, useRef, useState } from "react";
import {
  dayChangeDeclineReasonMaxLength,
  dayChangeDeclineReasonSchema,
  type DayChangeRequest,
  type DayChangeDetail,
  type BookingEventDay,
} from "@event-management/contracts/booking-requests";
import type { VenueConflict } from "@event-management/contracts/venue-conflict";
import {
  Avatar,
  Badge,
  Button,
  Dialog,
  FormField,
  Icon,
  Input,
  Textarea,
} from "@event-management/ui";
import { decideDayChange } from "../../../../lib/data/booking-requests/change-requests";
import { ApiError } from "../../../../lib/http/request";
import { VenueArrangementSummary } from "../../../booking-requests/VenueArrangementFields";
import { EventDayComparison } from "../../../booking-requests/EventDayComparison";
import { organizerBookingHref } from "../../../../lib/navigation/salikha-routes";
import { formatEnPh } from "../../../../lib/utils/formatting/dates";
import {
  bookingDate,
  bookingDateTime,
  bookingEventDayTime,
  closedDayChangeLabel,
} from "../../../booking-requests/BookingRequestDisplay";
import { useWriteAccess } from "../subscription/write-access";
import { VenueConflictAlert } from "./VenueConflictAlert";

export function requestType(request: DayChangeRequest) {
  return {
    cancel: "Cancellation",
    reschedule: "Reschedule",
    venue_change: "Venue change",
    service_change: "Service change",
    edit_day: "Event day edit",
  }[request.kind];
}

export function RequestCustomer({ request }: { request: DayChangeRequest }) {
  const initials = request.customerName
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();

  return (
    <span className="change-customer">
      <Avatar initials={initials} />
      <span>
        <strong>{request.customerName}</strong>
        <small>{request.eventType || "Event"}</small>
      </span>
    </span>
  );
}

const outcomes = {
  pending: ["Pending", "warning"],
  approved: ["Approved", "success"],
  declined: ["Declined", "danger"],
  closed: ["Closed", "cream"],
  outdated: ["Outdated", "neutral"],
} as const;

export function RequestOutcome({ request }: { request: DayChangeRequest }) {
  const [label, tone] = outcomes[request.status];

  return (
    <Badge className="change-outcome" tone={tone}>
      {label}
    </Badge>
  );
}

function CalendarDate({
  value,
  label,
  highlight,
}: {
  value: string;
  label: string;
  highlight?: boolean;
}) {
  const date = new Date(`${value}T00:00:00Z`);

  return (
    <div className={highlight ? "change-date highlighted" : "change-date"}>
      <div>{label}</div>
      <time dateTime={value}>
        <b>{date.getUTCDate()}</b>
        <span>
          <strong>
            {formatEnPh(date, {
              timeZone: "UTC",
              month: "short",
              year: "numeric",
            })}
          </strong>
          {formatEnPh(date, { timeZone: "UTC", weekday: "long" })}
        </span>
      </time>
    </div>
  );
}

const cancelWarning =
  "If this is the last active day, the entire booking will be cancelled.";

export type RequestDecision = "approve" | "decline";

function approvalLabel(request: DayChangeRequest) {
  return `Approve ${requestType(request).toLowerCase()}`;
}

export function ChangeRequestReview({
  request,
  workspaceHref,
  onDecision,
  liveDay,
  liveError,
  onRetryLive,
}: {
  request: DayChangeDetail;
  liveDay?: BookingEventDay | null;
  liveError?: string;
  onRetryLive?: () => void;
  workspaceHref: string;
  onDecision: (decision: RequestDecision) => void;
}) {
  const { manageBlocked } = useWriteAccess();
  const reasonId = useId();
  const move = request.kind === "reschedule";
  const pending = request.status === "pending";
  const approved = request.status === "approved";
  const needsLive =
    pending &&
    (request.kind === "venue_change" || request.kind === "service_change");

  return (
    <div className="change-review">
      <div className="change-summary">
        <RequestCustomer request={request} />
        <a
          href={organizerBookingHref(
            workspaceHref,
            request.bookingId,
            "booking",
            request.eventDayId,
          )}
        >
          View booking <Icon name="arrowUpRight" size={16} />
        </a>
      </div>
      <p className="change-submitted">
        Requested {bookingDateTime(request.createdAt, request.timeZone)}
      </p>
      <div className="change-dates">
        <CalendarDate
          value={request.date}
          label={
            !pending
              ? "Original date"
              : request.kind === "cancel"
                ? "Date to cancel"
                : "Current date"
          }
        />
        {move && request.proposedDate && (
          <>
            <Icon name="arrow" size={20} />
            <CalendarDate
              value={request.proposedDate}
              label={approved ? "Approved date" : "Requested date"}
              highlight={pending || approved}
            />
          </>
        )}
      </div>
      <p className="change-time">
        <Icon name="clock" size={16} />{" "}
        {bookingEventDayTime(request, request.timeZone)}
        {request.startsAt && (
          <span>
            {request.timeZone === "Asia/Manila"
              ? "Manila time"
              : request.timeZone}
          </span>
        )}
      </p>
      {needsLive && (
        <section aria-label="Current plan">
          <h3>Current plan</h3>
          {liveError ? (
            <div role="alert">
              <p>{liveError}</p>
              <Button variant="secondary" onClick={onRetryLive}>
                Retry current plan
              </Button>
            </div>
          ) : !liveDay ? (
            <p role="status">Loading current plan…</p>
          ) : request.kind === "venue_change" ? (
            liveDay.venueKind === "customer_provided" ||
            liveDay.venueKind === "help_requested" ? (
              <VenueArrangementSummary
                kind={liveDay.venueKind}
                customerVenue={liveDay.customerVenue}
              />
            ) : (
              <p>{liveDay.venueName ?? "No venue"}</p>
            )
          ) : (
            <ul>
              {liveDay.services.map((service) => (
                <li key={service.serviceLineId}>
                  <strong>{service.name}</strong>
                  {service.requestedPax != null &&
                    ` · ${service.requestedPax} guests`}
                  {service.requestedHours != null &&
                    ` · ${service.requestedHours} hours`}
                  {service.addonQuantities?.map((addon) => {
                    const name = service.addons?.find(
                      (item) => item.id === addon.addonId,
                    )?.label;

                    return name ? ` · ${name}: ${addon.quantity}` : null;
                  })}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {request.kind === "venue_change" && (
        <section aria-label="Venue proposal">
          {(["before", "after"] as const).map((side) => {
            const venue = request.payload.display[side];

            return (
              <div key={side}>
                <h3>
                  {side === "before"
                    ? "Venue when requested"
                    : "Proposed venue"}
                </h3>
                {venue.venueKind === "customer_provided" ||
                venue.venueKind === "help_requested" ? (
                  <VenueArrangementSummary
                    kind={venue.venueKind}
                    customerVenue={venue.customerVenue}
                  />
                ) : (
                  <p>
                    {venue.name ?? "No venue"}
                    {venue.venueKind === "included"
                      ? " · Included in package"
                      : venue.venueKind === "separate"
                        ? " · Chosen separately"
                        : ""}
                  </p>
                )}
              </div>
            );
          })}
        </section>
      )}
      {request.kind === "edit_day" && (
        <EventDayComparison
          before={request.payload.before}
          after={request.payload.after}
          timeZone={request.timeZone}
        />
      )}
      {request.kind === "service_change" && (
        <section aria-label="Service proposal">
          <h3>Proposed service changes</h3>
          {request.payload.changes.map((change, index) => {
            const display = request.payload.display.changes[index];

            const values = (value: typeof display.before) =>
              value
                ? [
                    value.requestedPax != null
                      ? `${value.requestedPax} guests`
                      : null,
                    value.requestedHours != null
                      ? `${value.requestedHours} hours`
                      : null,
                    ...(value.addonQuantities?.length === 0
                      ? ["No add-ons"]
                      : (value.addonQuantities ?? []).map(
                          (item) => `${item.name}: ${item.quantity}`,
                        )),
                  ]
                    .filter(Boolean)
                    .join(", ") || "No quantities"
                : "None";

            return (
              <div key={index}>
                <strong>
                  {display.name} · {change.op}
                </strong>
                <p>Before: {values(display.before)}</p>
                <p>After: {values(display.after)}</p>
              </div>
            );
          })}
        </section>
      )}
      {request.status === "pending" ? (
        <>
          {(move || request.kind === "cancel") && (
            <div className={move ? "change-impact" : "change-impact warning"}>
              <Icon name={move ? "info" : "alert"} size={18} />
              <div>
                <strong>
                  {move
                    ? "Only the date will change."
                    : "Approving releases the booked slot."}
                </strong>
                <p>
                  {move
                    ? "The time, venue, package and services stay the same."
                    : cancelWarning}
                </p>
              </div>
            </div>
          )}
          {manageBlocked && (
            <p className="change-blocked" id={reasonId}>
              {manageBlocked}
            </p>
          )}
          <div className="change-actions">
            <Button
              variant="secondary"
              disabled={!!manageBlocked}
              aria-describedby={manageBlocked ? reasonId : undefined}
              onClick={() => onDecision("decline")}
            >
              Decline
            </Button>
            <Button
              variant={request.kind === "cancel" ? "danger" : "primary"}
              disabled={!!manageBlocked || (needsLive && !liveDay)}
              aria-describedby={manageBlocked ? reasonId : undefined}
              onClick={() => onDecision("approve")}
            >
              {approvalLabel(request)}
            </Button>
          </div>
        </>
      ) : (
        <div className="change-record">
          <strong>
            {request.status === "closed"
              ? closedDayChangeLabel
              : outcomes[request.status][0]}
            {request.decidedAt &&
              request.status !== "closed" &&
              ` · ${bookingDateTime(request.decidedAt, request.timeZone)}`}
          </strong>
          <p>
            {request.status === "closed"
              ? "No decision was made on this request."
              : request.status === "outdated"
                ? "The event day changed after this request. The customer can open the latest plan."
                : approved
                  ? move
                    ? "The event was rescheduled."
                    : request.kind === "cancel"
                      ? "The event day was cancelled."
                      : "The proposed changes were approved."
                  : "The original plan was kept."}
          </p>
          {request.declineReason && (
            <>
              <h3>Reason shared with the customer</h3>
              <p>{request.declineReason}</p>
            </>
          )}
        </div>
      )}
    </div>
  );
}

export function DecisionDialog({
  request,
  slug,
  decision,
  onClose,
  onDecided,
}: {
  request: DayChangeDetail;
  slug: string;
  decision: RequestDecision;
  onClose: () => void;
  onDecided: (updated: DayChangeRequest) => void;
}) {
  const { manageBlocked } = useWriteAccess();
  const blockedId = useId();
  const [confirmed, setConfirmed] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [venueConflict, setVenueConflict] = useState<VenueConflict>();
  const [conflict, setConflict] = useState(false);
  const reasonField = useRef<HTMLTextAreaElement>(null);
  const checkbox = useRef<HTMLInputElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const decline = decision === "decline";
  const label = decline ? "Decline request" : approvalLabel(request);
  const move = request.kind === "reschedule";
  const scheduleChanged =
    move ||
    (request.kind === "edit_day" &&
      (request.payload.before.date !== request.payload.after.date ||
        request.payload.before.startsAt !== request.payload.after.startsAt ||
        request.payload.before.endsAt !== request.payload.after.endsAt));
  const valid = decline
    ? dayChangeDeclineReasonSchema.safeParse(reason).success
    : !scheduleChanged || confirmed;

  async function submit() {
    if (!valid || busy || manageBlocked || conflict) return;

    setBusy(true);
    setError("");
    setVenueConflict(undefined);
    setConflict(false);

    try {
      const updated = await decideDayChange(
        slug,
        request.id,
        decline
          ? { decision, declineReason: reason.trim() }
          : {
              decision,
              availabilityConfirmed: scheduleChanged ? confirmed : undefined,
            },
      );
      onDecided(updated);
    } catch (cause) {
      const isConflict = cause instanceof ApiError && cause.status === 409;
      const conflict =
        cause instanceof ApiError ? cause.venueConflict : undefined;

      setConflict(isConflict);
      setVenueConflict(conflict);
      setError(
        conflict
          ? ""
          : isConflict
            ? `${cause.message} Reload the page to review the latest state.`
            : cause instanceof ApiError
              ? cause.message
              : "Could not update this request. Please try again.",
      );
      setBusy(false);
    }
  }

  return (
    <Dialog
      className="change-confirm"
      title={`${label}?`}
      initialFocus={decline ? reasonField : scheduleChanged ? checkbox : back}
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <p>
          <strong>{request.customerName}</strong> ·{" "}
          {request.eventType || "Event"}
        </p>
        {decline ? (
          <>
            <p>The event stays booked for {bookingDate(request.date)}.</p>
            <FormField
              label="Reason for declining"
              description={`The customer will see this. ${reason.length}/${dayChangeDeclineReasonMaxLength} characters`}
              error={
                reason && !reason.trim()
                  ? "Enter a reason, not just spaces."
                  : undefined
              }
            >
              {(field) => (
                <Textarea
                  {...field}
                  ref={reasonField}
                  name="reason"
                  autoComplete="off"
                  required
                  rows={4}
                  maxLength={dayChangeDeclineReasonMaxLength}
                  disabled={busy}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                />
              )}
            </FormField>
          </>
        ) : scheduleChanged ? (
          <>
            {move ? (
              <p>
                Move the event from <strong>{bookingDate(request.date)}</strong>{" "}
                to <strong>{bookingDate(request.proposedDate)}</strong> at the
                same time.
              </p>
            ) : (
              <p>Confirm availability for the requested schedule.</p>
            )}
            <label className="change-check">
              <Input
                variant="plain"
                ref={checkbox}
                type="checkbox"
                name="availability"
                required
                checked={confirmed}
                disabled={busy}
                onChange={(event) => setConfirmed(event.target.checked)}
              />
              <span>
                I have verified the proposed date, crew, venue and services are
                available.
              </span>
            </label>
          </>
        ) : request.kind === "cancel" ? (
          <>
            <p>
              This will release the booked slot for {bookingDate(request.date)}.
            </p>
            <strong className="change-blocked">{cancelWarning}</strong>
          </>
        ) : (
          <p>Approve all proposed changes to this event day.</p>
        )}
        {venueConflict ? (
          <VenueConflictAlert
            conflict={venueConflict}
            timeZone={request.timeZone}
          />
        ) : (
          error && (
            <div role="alert">
              <p>{error}</p>
              {conflict && (
                <Button
                  variant="secondary"
                  type="button"
                  onClick={() => window.location.reload()}
                >
                  Reload requests
                </Button>
              )}
            </div>
          )
        )}
        {manageBlocked && (
          <p id={blockedId} className="change-blocked">
            {manageBlocked}
          </p>
        )}
        <div className="change-actions">
          <Button
            ref={back}
            variant="secondary"
            disabled={busy}
            onClick={onClose}
          >
            Go back
          </Button>
          <Button
            variant={
              decline || request.kind === "cancel" ? "danger" : "primary"
            }
            type="submit"
            pending={busy}
            disabled={!valid || !!manageBlocked || conflict}
            aria-describedby={manageBlocked ? blockedId : undefined}
          >
            {busy ? "Saving…" : label}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
