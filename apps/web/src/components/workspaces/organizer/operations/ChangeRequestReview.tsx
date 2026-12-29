import { useId, useRef, useState } from "react";
import {
  dayChangeDeclineReasonMaxLength,
  dayChangeDeclineReasonSchema,
  type DayChangeRequest,
} from "@event-management/contracts/booking-requests";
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
import { organizerBookingHref } from "../../../../lib/navigation/salikha-routes";
import { formatEnPh } from "../../../../lib/utils/formatting/dates";
import {
  bookingDate,
  bookingDateTime,
  bookingEventDayTime,
  closedDayChangeLabel,
} from "../../../booking-requests/BookingRequestDisplay";
import { useWriteAccess } from "../subscription/write-access";

export function requestType(request: DayChangeRequest) {
  return request.kind === "cancel" ? "Cancellation" : "Reschedule";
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
  approved: ["Approved", "success"],
  declined: ["Declined", "danger"],
  closed: ["Closed", "cream"],
} as const;

export function RequestOutcome({ request }: { request: DayChangeRequest }) {
  if (request.status === "pending") return null;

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

type ReviewProps = {
  request: DayChangeRequest;
  workspaceHref: string;
  onDecided: (updated: DayChangeRequest) => void;
  slug: string;
};

export function ChangeRequestReview({
  request,
  workspaceHref,
  slug,
  onDecided,
}: ReviewProps) {
  const { manageBlocked } = useWriteAccess();
  const [decision, setDecision] = useState<"approve" | "decline" | null>(null);
  const reasonId = useId();
  const move = request.kind === "reschedule";
  const pending = request.status === "pending";
  const approved = request.status === "approved";
  const approveLabel = move ? "Approve reschedule" : "Approve cancellation";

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
              : move
                ? "Current date"
                : "Date to cancel"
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
      {request.status === "pending" ? (
        <>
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
              onClick={() => setDecision("decline")}
            >
              Decline
            </Button>
            <Button
              variant={move ? "primary" : "danger"}
              disabled={!!manageBlocked}
              aria-describedby={manageBlocked ? reasonId : undefined}
              onClick={() => setDecision("approve")}
            >
              {approveLabel}
            </Button>
          </div>
          {decision && (
            <DecisionDialog
              request={request}
              slug={slug}
              onDecided={onDecided}
              decision={decision}
              onClose={() => setDecision(null)}
              label={decision === "decline" ? "Decline request" : approveLabel}
            />
          )}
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
              : approved
                ? move
                  ? "The event was rescheduled."
                  : "The event day was cancelled."
                : "The original date was kept."}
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

function DecisionDialog({
  request,
  slug,
  decision,
  label,
  onClose,
  onDecided,
}: Omit<ReviewProps, "workspaceHref"> & {
  decision: "approve" | "decline";
  label: string;
  onClose: () => void;
}) {
  const { manageBlocked } = useWriteAccess();
  const blockedId = useId();
  const [confirmed, setConfirmed] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const reasonField = useRef<HTMLTextAreaElement>(null);
  const checkbox = useRef<HTMLInputElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const decline = decision === "decline";
  const move = request.kind === "reschedule";
  const valid = decline
    ? dayChangeDeclineReasonSchema.safeParse(reason).success
    : !move || confirmed;

  async function submit() {
    if (!valid || busy || manageBlocked) return;

    setBusy(true);
    setError("");

    try {
      const updated = await decideDayChange(
        slug,
        request.id,
        decline
          ? { decision, declineReason: reason.trim() }
          : { decision, availabilityConfirmed: move ? confirmed : undefined },
      );
      onDecided(updated);
    } catch {
      setError("Could not update this request. Please try again.");
      setBusy(false);
    }
  }

  return (
    <Dialog
      className="change-confirm"
      title={`${label}?`}
      initialFocus={decline ? reasonField : move ? checkbox : back}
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
        ) : move ? (
          <>
            <p>
              Move the event from <strong>{bookingDate(request.date)}</strong>{" "}
              to <strong>{bookingDate(request.proposedDate)}</strong> at the
              same time.
            </p>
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
        ) : (
          <>
            <p>
              This will release the booked slot for {bookingDate(request.date)}.
            </p>
            <strong className="change-blocked">{cancelWarning}</strong>
          </>
        )}
        {error && <p role="alert">{error}</p>}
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
            variant={decline || !move ? "danger" : "primary"}
            type="submit"
            pending={busy}
            disabled={!valid || !!manageBlocked}
            aria-describedby={manageBlocked ? blockedId : undefined}
          >
            {busy ? "Saving…" : label}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
