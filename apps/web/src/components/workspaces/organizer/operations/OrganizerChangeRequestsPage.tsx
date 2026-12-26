import "../../../../styles/workspaces/organizer/change-requests.css";
import { useState, type Dispatch, type SetStateAction } from "react";
import {
  dayChangeDeclineReasonMaxLength,
  dayChangeDeclineReasonSchema,
} from "@event-management/contracts/booking-requests";
import {
  Avatar,
  Button,
  Dialog,
  Icon,
  Input,
  Tabs,
  Textarea,
} from "@event-management/ui";
import {
  decideDayChange,
  type DayChangeRequest,
} from "../../../../lib/data/booking-requests/change-requests";
import { organizerBookingHref } from "../../../../lib/navigation/salikha-routes";

import { bookingEventDayTime } from "../../../booking-requests/BookingRequestDisplay";

import { ReplacementSelections } from "./ReplacementSelections";
import type { ReplacementSelections as Selections } from "@event-management/contracts/inquiry-workflow";

function dateLabel(date: string) {
  return new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(new Date(`${date}T00:00:00Z`));
}

export function OrganizerChangeRequestsPage({
  slug,
  organizerId,
  workspaceHref,
  requests,
  setRequests,
  error,
  loading,
}: {
  slug: string;
  organizerId: string;
  workspaceHref: string;
  requests: DayChangeRequest[];
  setRequests: Dispatch<SetStateAction<DayChangeRequest[]>>;
  error: string;
  loading: boolean;
}) {
  const [tab, setTab] = useState("pending");
  const [selected, setSelected] = useState<DayChangeRequest | null>(null);
  const [decision, setDecision] = useState<"approve" | "decline" | null>(null);
  const [selections, setSelections] = useState<Selections>();
  const [confirmed, setConfirmed] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");

  const pending = requests.filter((request) => request.status === "pending");

  const rows = requests.filter((request) =>
    tab === "pending"
      ? request.status === "pending"
      : request.status !== "pending",
  );

  function close() {
    if (!busy) {
      setSelections(undefined);
      setSelected(null);
      setDecision(null);
      setConfirmed(false);
      setReason("");
      setActionError("");
    }
  }
  async function submit() {
    if (
      !selected ||
      !decision ||
      busy ||
      (decision === "decline" &&
        !dayChangeDeclineReasonSchema.safeParse(reason).success) ||
      (decision === "approve" && selected.kind === "reschedule" && !confirmed)
    )
      return;

    setBusy(true);
    setActionError("");

    try {
      const updated = await decideDayChange(
        slug,
        selected.id,
        decision,
        decision === "approve" && selected.kind === "reschedule"
          ? confirmed
          : undefined,
        selections,
        decision === "decline" ? reason.trim() : undefined,
      );
      setRequests((current) =>
        current.map((request) =>
          request.id === updated.id ? updated : request,
        ),
      );
      setSelections(undefined);
      setSelected(null);
      setDecision(null);
      setConfirmed(false);
      setReason("");
    } catch {
      setActionError("Could not update this request. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="change-requests">
      <header>
        <h1>Change requests</h1>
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
                  {request.status !== "pending" && ` · ${request.status}`}
                </small>
              </div>
              <div className="change-request-actions" role="cell">
                {request.status === "pending" && (
                  <>
                    <Button
                      variant="plain"
                      size="icon"
                      className="change-approve"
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
      {selected && (
        <Dialog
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
                <Button
                  variant={decision === "decline" ? "danger" : "primary"}
                  disabled={
                    busy ||
                    (decision === "decline" &&
                      !dayChangeDeclineReasonSchema.safeParse(reason)
                        .success) ||
                    (decision === "approve" &&
                      selected.kind === "reschedule" &&
                      !confirmed)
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
          {decision === "approve" && selected.kind === "reschedule" && (
            <>
              <ReplacementSelections
                organizerId={organizerId}
                inquiryId={selected.bookingId}
                dayId={selected.eventDayId}
                disabled={busy}
                onChange={(value) => {
                  setSelections(value);
                  setConfirmed(false);
                }}
              />
              <label>
                <Input
                  variant="plain"
                  type="checkbox"
                  checked={confirmed}
                  onChange={(event) => setConfirmed(event.target.checked)}
                />{" "}
                I have verified the proposed date, crew, venue and services are
                available.
              </label>
            </>
          )}
          {decision === "decline" && (
            <>
              <p>The original day will stay booked.</p>
              <label>
                Reason for declining
                <Textarea
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  maxLength={dayChangeDeclineReasonMaxLength}
                  required
                  disabled={busy}
                />
              </label>
            </>
          )}
          {decision === "approve" && selected.kind === "cancel" && (
            <p>This will release the booked slot for this day only.</p>
          )}
          {actionError && <p role="alert">{actionError}</p>}
        </Dialog>
      )}
    </section>
  );
}
