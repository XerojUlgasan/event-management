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
import {
  Button,
  DataTable,
  Drawer,
  Icon,
  Select,
  Tabs,
  type DataTableColumn,
} from "@event-management/ui";
import type { DayChangeRequest } from "../../../../lib/data/booking-requests/change-requests";
import { formatEnPhDate } from "../../../../lib/utils/formatting/dates";
import {
  bookingDate,
  closedDayChangeLabel,
} from "../../../booking-requests/BookingRequestDisplay";
import {
  ChangeRequestReview,
  RequestCustomer,
  RequestOutcome,
  requestType,
} from "./ChangeRequestReview";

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

function RequestTable({
  rows,
  history,
  onOpen,
}: {
  rows: DayChangeRequest[];
  history: boolean;
  onOpen: (id: string) => void;
}) {
  const columns: DataTableColumn<DayChangeRequest>[] = [
    {
      key: "customer",
      header: "Customer & event",
      cell: (request) => (
        <Button
          variant="plain"
          className="change-open"
          aria-haspopup="dialog"
          aria-label={`Review ${requestType(request).toLowerCase()} request from ${request.customerName} for ${bookingDate(request.date)}`}
          onClick={() => onOpen(request.id)}
        >
          <RequestCustomer request={request} />
        </Button>
      ),
    },
    {
      key: "type",
      header: "Request type",
      cell: (request) => <RequestKind request={request} />,
    },
    {
      key: "dates",
      header: "Event date",
      cell: (request) => <RequestDates request={request} />,
    },
    {
      key: "summary",
      header: history ? "Outcome" : "Submitted",
      cell: (request) => (
        <span className="change-row-end">
          {history ? (
            <span>
              <RequestOutcome request={request} />
              {request.status === "closed" && (
                <small>{closedDayChangeLabel}</small>
              )}
            </span>
          ) : (
            <time dateTime={request.createdAt}>
              {formatEnPhDate(new Date(request.createdAt), request.timeZone)}
            </time>
          )}
          <Icon name="chevron" size={17} />
        </span>
      ),
    },
  ];

  return (
    <DataTable
      label="Change requests"
      className="change-table"
      rows={rows}
      rowKey={(request) => request.id}
      columns={columns}
      minWidth={0}
    />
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
  const [receipt, setReceipt] = useState<DayChangeRequest | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const reviewId = useId();

  const phone = useSyncExternalStore(subscribeToWidth, isPhone, () => false);

  const pending = requests.filter((request) => request.status === "pending");

  const history = tab === "history";

  const rows = requests.filter(
    (request) =>
      (history ? request.status !== "pending" : request.status === "pending") &&
      (kind === "all" || request.kind === kind),
  );

  const selected = rows.find((request) => request.id === selectedId);

  // The decided row leaves the list, so its button cannot take focus back.
  useEffect(() => {
    if (receipt) heading.current?.focus();
  }, [receipt]);

  function select(id: string | null) {
    setReceipt(null);
    setSelectedId(id);
  }

  function changeTab(value: string, id: string | null = null) {
    setTab(value);
    setKind("all");
    select(id);
  }

  function onDecided(updated: DayChangeRequest) {
    setRequests((current) =>
      current.map((request) => (request.id === updated.id ? updated : request)),
    );
    setSelectedId(null);
    setReceipt(updated);
  }

  const review = selected && (
    <ChangeRequestReview
      key={selected.id}
      request={selected}
      slug={slug}
      workspaceHref={workspaceHref}
      onDecided={onDecided}
    />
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
      ) : phone ? (
        <ul
          className="change-list"
          aria-label={history ? "Request history" : "Pending requests"}
        >
          {rows.map((request) => {
            const open = selected === request;

            return (
              <li key={request.id}>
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
                    <RequestOutcome request={request} />
                  </span>
                  <RequestDates request={request} />
                  {request.status === "closed" && !open && (
                    <small>{closedDayChangeLabel}</small>
                  )}
                  <Icon className="change-pointer" name="chevron" size={17} />
                </Button>
                {open && <div id={reviewId}>{review}</div>}
              </li>
            );
          })}
        </ul>
      ) : (
        <>
          <RequestTable rows={rows} history={history} onOpen={select} />
          {selected && (
            <Drawer
              className="change-drawer"
              title={`${requestType(selected)} request`}
              status={<RequestOutcome request={selected} />}
              onClose={() => select(null)}
            >
              {review}
            </Drawer>
          )}
        </>
      )}
    </section>
  );
}
