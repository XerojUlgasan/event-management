import "../../../../styles/workspaces/organizer/change-requests.css";
import {
  useId,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import {
  dayChangeDeclineReasonMaxLength,
  dayChangeDeclineReasonSchema,
} from "@event-management/contracts/booking-requests";
import {
  Avatar,
  Button,
  Dialog,
  FormField,
  Icon,
  Input,
  Tabs,
  Textarea,
} from "@event-management/ui";
import {
  decideDayChange,
  type DayChangeRequest,
} from "../../../../lib/data/booking-requests/change-requests";
import {
  overLimitAdvisories,
  type DailyCapacityAdvisory,
} from "@event-management/contracts/daily-capacity";
import { organizerBookingHref } from "../../../../lib/navigation/salikha-routes";
import { ApiError } from "../../../../lib/http/request";

import {
  bookingEventDayTime,
  closedDayChangeLabel,
} from "../../../booking-requests/BookingRequestDisplay";
import { useWriteAccess } from "../subscription/write-access";

function dateLabel(date: string) {
  return new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(new Date(`${date}T00:00:00Z`));
}

export function OrganizerChangeRequestsPage({
  slug,
  workspaceHref,
  requests,
  setRequests,
  error,
  loading,
}: {
  slug: string;
  workspaceHref: string;
  requests: DayChangeRequest[];
  setRequests: Dispatch<SetStateAction<DayChangeRequest[]>>;
  error: string;
  loading: boolean;
}) {
  const [tab, setTab] = useState("pending");
  const [selected, setSelected] = useState<DayChangeRequest | null>(null);
  const [decision, setDecision] = useState<"approve" | "decline" | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [capacity, setCapacity] = useState<DailyCapacityAdvisory[]>([]);
  const [capacityAck, setCapacityAck] = useState(false);
  const [actionError, setActionError] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const decided = useRef(false);

  // The decided row leaves the list, so its button cannot take focus back.
  useEffect(() => {
    if (selected || !decided.current) return;

    decided.current = false;
    heading.current?.focus();
  }, [selected]);

  const pending = requests.filter((request) => request.status === "pending");

  const rows = requests.filter((request) =>
    tab === "pending"
      ? request.status === "pending"
      : request.status !== "pending",
  );

  function close() {
    if (!busy) {
      setSelected(null);
      setDecision(null);
      setConfirmed(false);
      setReason("");
      setCapacity([]);
      setCapacityAck(false);
      setActionError("");
    }
  }
  const { manageBlocked } = useWriteAccess();
  const pageLine = useId();
  const dialogLine = useId();

  async function submit() {
    if (
      manageBlocked ||
      !selected ||
      !decision ||
      busy ||
      (decision === "decline" &&
        !dayChangeDeclineReasonSchema.safeParse(reason).success) ||
      (decision === "approve" &&
        selected.kind === "reschedule" &&
        !confirmed) ||
      (decision === "approve" && capacity.length > 0 && !capacityAck)
    )
      return;

    setBusy(true);
    setActionError("");

    try {
      const updated = await decideDayChange(
        slug,
        selected.id,
        decision === "decline"
          ? { decision, declineReason: reason.trim() }
          : {
              decision,
              availabilityConfirmed:
                selected.kind === "reschedule" ? confirmed : undefined,
              ...(capacity.length
                ? {
                    acknowledgedDailyCapacity: capacity.map(
                      (advisory) => advisory.acknowledgement,
                    ),
                  }
                : {}),
            },
      );

      setRequests((current) =>
        current.map((request) =>
          request.id === updated.id ? updated : request,
        ),
      );
      decided.current = true;
      setSelected(null);
      setDecision(null);
      setConfirmed(false);
      setCapacity([]);
      setCapacityAck(false);
      setReason("");
    } catch (cause) {
      if (cause instanceof ApiError && cause.dailyCapacity?.length) {
        setCapacity(overLimitAdvisories(cause.dailyCapacity));
        setCapacityAck(false);
        setActionError("");
      } else setActionError("Could not update this request. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="change-requests">
      <header>
        <h1 ref={heading} tabIndex={-1}>
          Change requests
        </h1>
        <p>Review requests to cancel or reschedule an event day.</p>
      </header>
      <Tabs
        aria-label="Change request status"
        active={tab}
        onChange={setTab}
        items={[
          { value: "pending", label: "Pending", count: pending.length },
          { value: "history", label: "History" },
        ]}
      />
      {loading ? (
        <p>Loading change requests…</p>
      ) : error ? (
        <p role="alert">
          {error}{" "}
          <Button variant="link" onClick={() => window.location.reload()}>
            Retry
          </Button>
        </p>
      ) : rows.length === 0 ? (
        <p>No {tab === "pending" ? "pending requests" : "request history"}.</p>
      ) : (
        <div
          className="change-request-table"
          role="table"
          aria-label="Change requests"
        >
          <div className="change-request-head" role="row">
            <span role="columnheader">Customer</span>
            <span role="columnheader">Event day</span>
            <span role="columnheader">Request</span>
            <span role="columnheader">Actions</span>
          </div>
          {rows.map((request) => (
            <div className="change-request-row" role="row" key={request.id}>
              <div className="change-request-customer" role="cell">
                <Avatar
                  initials={request.customerName
                    .trim()
                    .split(/\s+/)
                    .slice(0, 2)
                    .map((part) => part[0])
                    .join("")
                    .toUpperCase()}
                />
                <span>
                  <strong>{request.customerName}</strong>
                  <small>{request.eventType || "Event"}</small>
                </span>
              </div>
              <div className="change-request-day" role="cell">
                <strong>{dateLabel(request.date)}</strong>
                <small>
                  {request.startsAt
                    ? `${bookingEventDayTime(request, request.timeZone)} · ${request.timeZone}`
                    : "Time not set"}
                </small>
              </div>
              <div className="change-request-kind" role="cell">
                <strong>
                  {request.kind === "cancel" ? "Cancellation" : "Reschedule"}
                </strong>
                <small>
                  {request.proposedDate
                    ? `Proposed: ${dateLabel(request.proposedDate)}`
                    : "Requested"}
                  {request.status !== "pending" &&
                    ` · ${
                      request.status === "closed"
                        ? closedDayChangeLabel
                        : request.status
                    }`}
                </small>
              </div>
              <div className="change-request-actions" role="cell">
                {request.status === "pending" && (
                  <>
                    <Button
                      variant="plain"
                      size="icon"
                      className="change-approve"
                      disabled={!!manageBlocked}
                      aria-describedby={manageBlocked ? pageLine : undefined}
                      aria-label={`Approve request from ${request.customerName}`}
                      onClick={() => {
                        setSelected(request);
                        setDecision("approve");
                      }}
                    >
                      <Icon name="check" />
                    </Button>
                    <Button
                      variant="plain"
                      size="icon"
                      className="change-decline"
                      disabled={!!manageBlocked}
                      aria-describedby={manageBlocked ? pageLine : undefined}
                      aria-label={`Decline request from ${request.customerName}`}
                      onClick={() => {
                        setSelected(request);
                        setDecision("decline");
                      }}
                    >
                      <Icon name="close" />
                    </Button>
                  </>
                )}
                <details
                  onBlur={(event) => {
                    if (!event.currentTarget.contains(event.relatedTarget))
                      event.currentTarget.open = false;
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      event.currentTarget.open = false;
                      event.currentTarget.querySelector("summary")?.focus();
                    }
                  }}
                >
                  <summary
                    aria-label={`More actions for ${request.customerName}`}
                  >
                    <Icon name="more" />
                  </summary>
                  <div>
                    <Button
                      variant="plain"
                      onClick={() => {
                        setSelected(request);
                        setDecision(null);
                      }}
                    >
                      Request details
                    </Button>
                    <a
                      href={organizerBookingHref(
                        workspaceHref,
                        request.bookingId,
                        "booking",
                        request.eventDayId,
                      )}
                    >
                      View booking
                    </a>
                  </div>
                </details>
              </div>
            </div>
          ))}
        </div>
      )}
      {manageBlocked && <p id={pageLine}>{manageBlocked}</p>}
      {selected && (
        <Dialog
          className="change-request-dialog"
          title={
            decision
              ? `${decision === "approve" ? "Approve" : "Decline"} request?`
              : "Request details"
          }
          onClose={close}
          actions={
            decision ? (
              <>
                <Button variant="secondary" disabled={busy} onClick={close}>
                  Cancel
                </Button>
                {manageBlocked && <p id={dialogLine}>{manageBlocked}</p>}
                <Button
                  variant={
                    decision === "decline" || selected.kind === "cancel"
                      ? "danger"
                      : "primary"
                  }
                  aria-describedby={manageBlocked ? dialogLine : undefined}
                  disabled={
                    !!manageBlocked ||
                    busy ||
                    (decision === "decline" &&
                      !dayChangeDeclineReasonSchema.safeParse(reason)
                        .success) ||
                    (decision === "approve" &&
                      selected.kind === "reschedule" &&
                      !confirmed) ||
                    (decision === "approve" &&
                      capacity.length > 0 &&
                      !capacityAck)
                  }
                  pending={busy}
                  onClick={() => void submit()}
                >
                  {decision === "approve" ? "Approve" : "Decline"}
                </Button>
              </>
            ) : undefined
          }
        >
          <p>
            {selected.customerName} requested{" "}
            {selected.kind === "cancel" ? "cancellation" : "rescheduling"} for{" "}
            {dateLabel(selected.date)}
            {selected.proposedDate
              ? ` to ${dateLabel(selected.proposedDate)}`
              : ""}
            .
          </p>
          {decision === "approve" && capacity.length > 0 && (
            <div className="change-request-capacity-warning" role="alert">
              <h3>Daily booking limit reached</h3>
              {capacity.map((advisory) => (
                <p key={advisory.acknowledgement}>
                  {advisory.venueName ?? "This venue"} has {advisory.count}{" "}
                  {advisory.count === 1 ? "booking" : "bookings"} on{" "}
                  {dateLabel(advisory.date)}. The limit is {advisory.limit}.
                  Approving this move will bring the total to{" "}
                  {advisory.projectedCount}.
                </p>
              ))}
            </div>
          )}
          {decision === "approve" && capacity.length > 0 && (
            <label className="change-request-check">
              <Input
                variant="plain"
                type="checkbox"
                checked={capacityAck}
                onChange={(event) => setCapacityAck(event.target.checked)}
              />
              <span>
                I reviewed the daily booking limit warning and want to approve
                this move anyway.
              </span>
            </label>
          )}
          {decision === "approve" && selected.kind === "reschedule" && (
            <label className="change-request-check">
              <Input
                variant="plain"
                type="checkbox"
                checked={confirmed}
                onChange={(event) => setConfirmed(event.target.checked)}
              />
              <span>
                I have verified the proposed date, crew, venue and services are
                available.
              </span>
            </label>
          )}
          {decision === "decline" && (
            <>
              <p>The original day will stay booked.</p>
              <FormField
                label="Reason for declining"
                description={`The customer will see this. ${reason.length}/${dayChangeDeclineReasonMaxLength} characters`}
              >
                {(field) => (
                  <Textarea
                    {...field}
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                    maxLength={dayChangeDeclineReasonMaxLength}
                    required
                    disabled={busy}
                  />
                )}
              </FormField>
            </>
          )}
          {decision === "approve" && selected.kind === "cancel" && (
            <>
              <p>This will release the booked slot for this day.</p>
              <p className="change-request-warning">
                If this is the last active day, the whole booking will be
                cancelled.
              </p>
            </>
          )}
          {actionError && <p role="alert">{actionError}</p>}
        </Dialog>
      )}
    </section>
  );
}
