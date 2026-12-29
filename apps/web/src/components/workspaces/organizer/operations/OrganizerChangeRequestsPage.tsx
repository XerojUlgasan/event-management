import "../../../../styles/workspaces/organizer/change-requests.css";
import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type Dispatch,
  type SetStateAction,
} from "react";
import { Button, Icon, Select, Tabs } from "@event-management/ui";
import type { DayChangeRequest } from "../../../../lib/data/booking-requests/change-requests";
import { formatEnPhDate } from "../../../../lib/utils/formatting/dates";
import {
  bookingDate,
  closedDayChangeLabel,
} from "../../../booking-requests/BookingRequestDisplay";
import {
  ChangeRequestReview,
  DecisionDialog,
  type RequestDecision,
  RequestCustomer,
  RequestOutcome,
  requestType,
} from "./ChangeRequestReview";
import { EventDateTile } from "./EventDateTile";

const phoneQuery = "(max-width: 679px)";

const isPhone = () => window.matchMedia(phoneQuery).matches;

function subscribeToWidth(listener: () => void) {
  const query = window.matchMedia(phoneQuery);
  query.addEventListener("change", listener);

  return () => query.removeEventListener("change", listener);
}

function RequestDates({ request }: { request: DayChangeRequest }) {
  return (
    <span className="change-row-dates">
      <time dateTime={request.date}>{bookingDate(request.date)}</time>
      {request.proposedDate && (
        <>
          <Icon name="arrow" size={16} />
          <time dateTime={request.proposedDate}>
            {bookingDate(request.proposedDate)}
          </time>
        </>
      )}
    </span>
  );
}

function RequestKind({ request }: { request: DayChangeRequest }) {
  return (
    <span className={`change-kind ${request.kind}`}>
      {requestType(request)}
    </span>
  );
}

function RequestCard({ request }: { request: DayChangeRequest }) {
  return (
    <>
      <span className="change-identity">
        <EventDateTile value={request.date} />
        <span className="change-subject">
          <strong>{request.eventType || "Event"}</strong>
          <span>{request.customerName}</span>
          <small>
            Requested{" "}
            <time dateTime={request.createdAt}>
              {formatEnPhDate(new Date(request.createdAt), request.timeZone)}
            </time>
          </small>
        </span>
        <RequestOutcome request={request} />
      </span>
      <span className="change-card-foot">
        <span className="change-intent">
          <RequestKind request={request} />
          {request.proposedDate && (
            <>
              <Icon name="arrow" size={16} />
              <time dateTime={request.proposedDate}>
                {bookingDate(request.proposedDate)}
              </time>
            </>
          )}
        </span>
        <span className="change-view">
          {request.status === "pending" ? "Review request" : "View details"}
          <Icon name="chevron" size={13} />
        </span>
      </span>
      {request.status === "closed" && <small>{closedDayChangeLabel}</small>}
    </>
  );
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
  const [kind, setKind] = useState("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Keep confirmation mounted when the review moves between the list and the side panel.
  const [decision, setDecision] = useState<{
    id: string;
    action: RequestDecision;
  } | null>(null);
  const [receipt, setReceipt] = useState<DayChangeRequest | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const reviewId = useId();
  const details = useRef<HTMLElement>(null);

  const phone = useSyncExternalStore(subscribeToWidth, isPhone, () => false);

  const pending = requests.filter((request) => request.status === "pending");

  const history = tab === "history";

  const rows = requests.filter(
    (request) =>
      (history ? request.status !== "pending" : request.status === "pending") &&
      (kind === "all" || request.kind === kind),
  );

  const selected =
    rows.find((request) => request.id === selectedId) ??
    (phone ? undefined : rows[0]);

  // The decided row leaves the list, so its button cannot take focus back.
  useEffect(() => {
    if (receipt) heading.current?.focus();
  }, [receipt]);

  function select(id: string | null) {
    setDecision(null);
    setReceipt(null);
    setSelectedId(id);
  }

  function focusReview() {
    window.requestAnimationFrame(() => {
      details.current?.focus({ preventScroll: true });
      details.current?.scrollIntoView({ block: "nearest" });
    });
  }

  function changeTab(value: string, id: string | null = null) {
    setTab(value);
    setKind("all");
    select(id);

    if (id) focusReview();
  }

  function onDecided(updated: DayChangeRequest) {
    setRequests((current) =>
      current.map((request) => (request.id === updated.id ? updated : request)),
    );
    setDecision(null);
    setSelectedId(null);
    setReceipt(updated);
  }

  const review = selected && (
    <aside
      id={reviewId}
      key={selected.id}
      ref={details}
      tabIndex={-1}
      aria-label="Request details"
      className="change-detail"
    >
      {!phone && (
        <div className="change-detail-head">
          <h2>
            <Icon name="clipboard" size={17} />
            {requestType(selected)} request
          </h2>
          <RequestOutcome request={selected} />
        </div>
      )}
      <ChangeRequestReview
        request={selected}
        workspaceHref={workspaceHref}
        onDecision={(action) => {
          setSelectedId(selected.id);
          setDecision({ id: selected.id, action });
        }}
      />
    </aside>
  );

  return (
    <section className="change-requests">
      <h1 ref={heading} tabIndex={-1}>
        Change requests
      </h1>
      <div className="change-tools">
        <Tabs
          aria-label="Change request status"
          active={tab}
          onChange={(value) => changeTab(value)}
          items={[
            {
              value: "pending",
              label: "Pending",
              count: loading || error ? undefined : pending.length,
            },
            { value: "history", label: "History" },
          ]}
        />
        <Select
          aria-label="Request type"
          name="kind"
          value={kind}
          disabled={loading || !!error}
          onChange={(event) => {
            setKind(event.target.value);
            select(null);
          }}
        >
          <option value="all">All types</option>
          <option value="reschedule">Reschedule</option>
          <option value="cancel">Cancellation</option>
        </Select>
      </div>
      {receipt && (
        <div className="change-receipt" role="status">
          <Icon name="check" size={18} />
          <span>
            {requestType(receipt)} {receipt.status} for {receipt.customerName}.
          </span>
          <Button
            variant="link"
            onClick={() => changeTab("history", receipt.id)}
          >
            View in History
          </Button>
          <Button
            variant="plain"
            size="icon"
            aria-label="Dismiss"
            onClick={() => {
              setReceipt(null);
              heading.current?.focus();
            }}
          >
            <Icon name="close" size={17} />
          </Button>
        </div>
      )}
      {loading || error || !rows.length ? (
        <div className="change-empty" role={error ? "alert" : "status"}>
          {loading ? (
            <>
              <Icon name="spinner" />
              <h2>Loading change requests…</h2>
            </>
          ) : error ? (
            <>
              <Icon name="alert" />
              <h2>{error}</h2>
              <Button
                variant="secondary"
                onClick={() => window.location.reload()}
              >
                Retry
              </Button>
            </>
          ) : kind !== "all" ? (
            <>
              <h2>No matching requests</h2>
              <Button variant="secondary" onClick={() => setKind("all")}>
                Show all types
              </Button>
            </>
          ) : history ? (
            <>
              <Icon name="clock" />
              <h2>No request history yet</h2>
              <p>Approved, declined and closed requests will appear here.</p>
            </>
          ) : (
            <>
              <Icon name="check" />
              <h2>No pending requests.</h2>
              <p>
                New requests to reschedule or cancel an event day will appear
                here.
              </p>
            </>
          )}
        </div>
      ) : (
        <div className={phone ? undefined : "change-browser"}>
          <ul
            className={phone ? "change-list" : "change-cards"}
            aria-label={history ? "Request history" : "Pending requests"}
          >
            {rows.map((request) => {
              const open = selected === request;

              return (
                <li key={request.id}>
                  {phone ? (
                    <Button
                      variant="plain"
                      className="change-toggle"
                      aria-expanded={open}
                      aria-controls={open ? reviewId : undefined}
                      onClick={() => select(open ? null : request.id)}
                    >
                      <RequestCustomer request={request} />
                      <span className="change-mobile-meta">
                        <RequestKind request={request} />
                        {history && <RequestOutcome request={request} />}
                      </span>
                      <RequestDates request={request} />
                      {request.status === "closed" && !open && (
                        <small>{closedDayChangeLabel}</small>
                      )}
                      <Icon
                        className="change-pointer"
                        name="chevron"
                        size={17}
                      />
                    </Button>
                  ) : (
                    <Button
                      variant="plain"
                      className="change-card"
                      aria-controls={reviewId}
                      aria-pressed={open}
                      onClick={(event) => {
                        select(request.id);

                        if (event.detail === 0) focusReview();
                      }}
                    >
                      <RequestCard request={request} />
                    </Button>
                  )}
                  {phone && open && review}
                </li>
              );
            })}
          </ul>
          {!phone && review}
        </div>
      )}
      {decision &&
        selected?.id === decision.id &&
        selected.status === "pending" && (
          <DecisionDialog
            request={selected}
            slug={slug}
            decision={decision.action}
            onClose={() => setDecision(null)}
            onDecided={onDecided}
          />
        )}
    </section>
  );
}
