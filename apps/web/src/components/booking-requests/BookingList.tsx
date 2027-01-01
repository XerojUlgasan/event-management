import {
  inquiryTerminalState,
  type CustomerBookingFilters,
  type CustomerBookingOptions,
} from "@event-management/contracts/booking-requests";
import { usePagination } from "../../lib/pagination/use-pagination";
import { useRequestGeneration } from "../../lib/pagination/use-request-generation";
import { formatEnPhDate } from "../../lib/utils/formatting/dates";
import { navigateWorkspace } from "../../lib/navigation/workspace-navigation";
import { getMyBookingRequest } from "../../lib/data/booking-requests/requests";
import { Pagination, Textarea, useNotifications } from "@event-management/ui";
import { MAX_BOOKING_REASON_LENGTH } from "@event-management/contracts/limits/booking-requests";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  Button,
  Icon,
  MonthCalendar,
  PageHeader,
  Panel,
  Tabs,
} from "@event-management/ui";
import {
  cancelMyBookingRequest,
  getAdminBookingRequestsPage,
  getBookingRequestCalendar,
  getMyBookingRequests,
  type BookingRequest,
  type BookingStatus,
} from "../../lib/data/booking-requests/requests";

import {
  requestedSummary,
  bookingStatusLabels as labels,
  bookingDate as preferredDateLabel,
  bookingRequestLabel,
  BookingStatusBadge,
} from "./BookingRequestDisplay";
import { BookingDetails } from "./BookingDetails";
import { CustomerEventFilters } from "./CustomerEventFilters";
import { CustomerEventTimeline } from "./CustomerEventTimeline";
import { latestCustomerEvent } from "../../lib/services/booking-requests/customer-event-timeline";
import { adminBookingRequestPath } from "../app/routes";

export function BookingList(props: {
  admin?: boolean;
  readOnly?: boolean;
  onExplore?: () => void;
  onOpenChat?: (bookingId: string) => void;
  requestedId?: string | null;
  refreshKey?: number;
}) {
  return props.admin ? <AdminBookingList /> : <BookingCards {...props} />;
}

type CustomerPageRequest = { cursor?: string; includeFilterOptions?: boolean };

function BookingCards({
  onExplore,
  onOpenChat,
  requestedId,
  refreshKey = 0,
}: {
  onExplore?: () => void;
  onOpenChat?: (bookingId: string) => void;
  requestedId?: string | null;
  refreshKey?: number;
}) {
  const { notify, notifyError } = useNotifications();
  const eventsPage = useRef<HTMLDivElement>(null);
  const detailsOpener = useRef<HTMLElement | null>(null);
  const detailGeneration = useRef(0);
  const mounted = useRef(true);
  const generation = useRequestGeneration();
  const loadedOptionsRevision = useRef<number | null>(null);
  const [options, setOptions] = useState<CustomerBookingOptions>();
  const [filters, setFilters] = useState<CustomerBookingFilters>({});
  const [initialSection, setInitialSection] = useState<
    "overview" | "quotation"
  >("overview");
  const [initialDayId, setInitialDayId] = useState<string | undefined>();
  const [changeRequestsRevision, setChangeRequestsRevision] = useState(0);
  const [items, setItems] = useState<BookingRequest[]>([]);
  const [manualBooking, setManualBooking] = useState<BookingRequest | null>(
    null,
  );
  const [linkedBooking, setLinkedBooking] = useState<BookingRequest | null>(
    null,
  );
  const [linkError, setLinkError] = useState<{
    id: string;
    message: string;
  } | null>(null);
  const [linkAttempt, setLinkAttempt] = useState(0);
  const selected = requestedId
    ? linkedBooking?.id === requestedId
      ? linkedBooking
      : null
    : manualBooking;
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<{
    message: string;
    request: CustomerPageRequest;
  }>();
  const [cancelError, setCancelError] = useState("");
  const [busy, setBusy] = useState("");
  const [nextCursor, setNextCursor] = useState<string | null>(null);

  const [now, setNow] = useState(() => new Date());

  const filterFieldsId = useId();
  const filterToggle = useRef<HTMLButtonElement>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filterCount = Object.values(filters).filter(Boolean).length;
  const hasFilters = filterCount > 0;
  const showFilters = options && (options.organizers.length > 0 || hasFilters);

  useEffect(() => {
    mounted.current = true;

    const timer = window.setInterval(() => setNow(new Date()), 60_000);

    return () => {
      mounted.current = false;
      generation.bump();
      window.clearInterval(timer);
    };
  }, [generation]);

  const load = useCallback(
    async (request: CustomerPageRequest) => {
      const current = generation.bump();
      const { cursor, includeFilterOptions } = request;

      if (cursor) setLoadingMore(true);
      else setLoading(true);

      setError(undefined);

      try {
        const result = await getMyBookingRequests(
          cursor,
          filters,
          includeFilterOptions,
        );

        if (!mounted.current || !generation.isCurrent(current)) return;

        if (includeFilterOptions) {
          setOptions(result.filterOptions);
          loadedOptionsRevision.current = refreshKey;
        }

        setItems((rows) => {
          if (!cursor) return result.bookingRequests;

          const ids = new Set(rows.map((row) => row.id));

          return [
            ...rows,
            ...result.bookingRequests.filter((row) => !ids.has(row.id)),
          ];
        });
        setNextCursor(result.nextCursor);
      } catch (cause) {
        if (mounted.current && generation.isCurrent(current))
          setError({
            message: notifyError(cause, "Unable to load your event requests."),
            request,
          });
      } finally {
        if (mounted.current && generation.isCurrent(current)) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [filters, generation, notifyError, refreshKey],
  );

  useEffect(() => {
    void load({
      includeFilterOptions: loadedOptionsRevision.current !== refreshKey,
    });
  }, [load, refreshKey]);

  function changeFilters(next: CustomerBookingFilters) {
    generation.bump();
    setItems([]);
    setNextCursor(null);
    setError(undefined);
    setLoadingMore(false);
    setLoading(true);
    setFilters(next);
  }

  useEffect(() => {
    if (!requestedId) return;

    let active = true;
    detailsOpener.current = null;
    setLinkedBooking(null);
    setLinkError(null);
    setManualBooking(null);
    setInitialSection("overview");
    setInitialDayId(undefined);
    setCancelError("");
    getMyBookingRequest(requestedId)
      .then((result) => {
        if (active) setLinkedBooking(result.bookingRequest);
      })
      .catch((cause) => {
        if (active)
          setLinkError({
            id: requestedId,
            message: notifyError(cause, "Unable to load this event request."),
          });
      });

    return () => {
      active = false;
    };
  }, [requestedId, notifyError, linkAttempt]);

  const restoreListFocus = useCallback(() => {
    const opener = detailsOpener.current;

    if (opener?.isConnected) {
      opener.focus({ preventScroll: true });

      return;
    }

    // Direct links and requests moved out of the list have no opener.
    const heading = eventsPage.current?.querySelector("h1");

    if (heading) {
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    }
  }, []);

  function dismissLink() {
    const url = new URL(window.location.href);
    url.searchParams.delete("bookingRequest");
    navigateWorkspace(`${url.pathname}${url.search}${url.hash}`, true);
  }

  const saveItem = (updated: BookingRequest) => {
    const apply = (current: BookingRequest | null) =>
      current?.id === updated.id
        ? latestCustomerEvent(current, updated)
        : current;

    setManualBooking(apply);
    setLinkedBooking(apply);
    setItems((rows) =>
      rows.map((row) =>
        row.id === updated.id ? latestCustomerEvent(row, updated) : row,
      ),
    );
  };

  const cancel = async (id: string, reason: string) => {
    setBusy(id);
    setCancelError("");

    try {
      const result = await cancelMyBookingRequest(id, reason.trim());

      if (!mounted.current) return;

      saveItem(result.bookingRequest);
      notify("Booking request cancelled.");
    } catch (cause) {
      if (mounted.current)
        setCancelError(notifyError(cause, "Unable to cancel request."));
    } finally {
      if (mounted.current) setBusy("");
    }
  };

  return (
    <div className="customer-events-page" ref={eventsPage}>
      <PageHeader
        title="My events"
        description="Your plans, requested dates, and updates from your organizers."
        actions={
          showFilters && (
            <Button
              ref={filterToggle}
              className="customer-event-filter-toggle"
              variant={filtersOpen ? "primary" : "secondary"}
              aria-expanded={filtersOpen}
              aria-controls={filterFieldsId}
              onClick={() => setFiltersOpen((open) => !open)}
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.65"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="M3 7h5m4 0h9M3 17h9m4 0h5" />
                <circle cx="10" cy="7" r="2.35" />
                <circle cx="14" cy="17" r="2.35" />
              </svg>
              {filtersOpen ? "Hide filters" : "Filters"}
              {hasFilters && ` (${filterCount})`}
            </Button>
          )
        }
      />
      {showFilters && (
        <CustomerEventFilters
          id={filterFieldsId}
          expanded={filtersOpen}
          toggle={filterToggle}
          filters={filters}
          options={options}
          onChange={changeFilters}
        />
      )}
      {loading && (
        <div className="customer-events-loading" role="status">
          <span>Loading your event requests…</span>
          <div aria-hidden="true" />
          <div aria-hidden="true" />
          <div aria-hidden="true" />
        </div>
      )}
      {!loading && !error && items.length === 0 && (
        <section
          className="customer-events-empty"
          aria-labelledby="events-empty-title"
        >
          <span className="customer-events-empty-icon">
            <Icon name="calendar" size={28} />
          </span>
          <h2 id="events-empty-title">
            {hasFilters
              ? "No requests match these filters"
              : "No event requests yet"}
          </h2>
          <p>
            {hasFilters
              ? "Clear your filters to see all your requests."
              : "Browse organizers, packages, services, and venues to start planning."}
          </p>
          {hasFilters ? (
            <Button variant="secondary" onClick={() => changeFilters({})}>
              Clear filters
            </Button>
          ) : (
            onExplore && (
              <Button onClick={onExplore} icon="arrow">
                Browse Catalogs
              </Button>
            )
          )}
        </section>
      )}
      {!loading && items.length > 0 && (
        <>
          <CustomerEventTimeline
            refreshKey={changeRequestsRevision}
            items={items}
            now={now}
            onDetails={(item, opener, section, dayId) => {
              setInitialDayId(dayId);
              detailsOpener.current =
                opener.closest("details")?.querySelector("summary") ?? opener;
              setCancelError("");
              setInitialSection(section);

              if (requestedId) dismissLink();

              const current = ++detailGeneration.current;
              setManualBooking(null);
              void getMyBookingRequest(item.id).then(
                ({ bookingRequest }) => {
                  if (mounted.current && current === detailGeneration.current)
                    setManualBooking(bookingRequest);
                },
                (cause) => {
                  if (mounted.current && current === detailGeneration.current)
                    notifyError(cause, "Unable to load event details.");
                },
              );
            }}
            onOpenChat={onOpenChat}
          />
        </>
      )}
      {requestedId && linkError?.id === requestedId && (
        <div className="customer-events-error" role="alert">
          <p>{linkError.message}</p>
          <Button
            variant="secondary"
            onClick={() => setLinkAttempt((current) => current + 1)}
          >
            Retry booking details
          </Button>
        </div>
      )}
      {error && (
        <div className="customer-events-error" role="alert">
          <h2>Couldn’t load your requests</h2>
          <p>{error.message}</p>
          <Button variant="secondary" onClick={() => void load(error.request)}>
            Try again
          </Button>
        </div>
      )}
      {!loading && nextCursor && !error && (
        <div className="customer-events-load-more">
          <p>Earlier requests may include more upcoming dates.</p>
          <Button
            variant="secondary"
            pending={loadingMore}
            onClick={() => void load({ cursor: nextCursor })}
          >
            {loadingMore
              ? "Loading earlier requests…"
              : "Load earlier requests"}
          </Button>
        </div>
      )}
      <p className="customer-events-live" role="status">
        {loadingMore
          ? "Loading earlier requests…"
          : !loading && items.length
            ? `${items.length} requests loaded.`
            : ""}
      </p>
      {selected && (
        <BookingDetails
          key={selected.id}
          item={selected}
          initialSection={initialSection}
          initialDayId={initialDayId}
          onRestoreFocus={restoreListFocus}
          onOpenChat={onOpenChat}
          onClose={() => {
            if (!busy) {
              setManualBooking(null);
              setLinkedBooking(null);

              if (requestedId) dismissLink();
            }
          }}
          onSaved={saveItem}
          onRequestsChanged={() =>
            setChangeRequestsRevision((value) => value + 1)
          }
          requestActions={
            <>
              {cancelError && <p role="alert">{cancelError}</p>}
              {!inquiryTerminalState(selected) && (
                <CancelForm
                  key={selected.id}
                  item={selected}
                  busy={busy === selected.id}
                  onCancel={cancel}
                />
              )}
            </>
          }
        />
      )}
    </div>
  );
}

function CancelForm({
  item,
  busy,
  onCancel,
}: {
  item: BookingRequest;
  busy: boolean;
  onCancel: (id: string, reason: string) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");

  if (!open)
    return (
      <div className="booking-cancel">
        <Button variant="secondary" onClick={() => setOpen(true)}>
          Cancel request
        </Button>
      </div>
    );

  return (
    <form
      className="booking-cancel-confirm"
      onSubmit={(event) => {
        event.preventDefault();

        if (reason.trim()) void onCancel(item.id, reason);
      }}
    >
      <h3>Cancel this request?</h3>
      <p>Tell the team why you are cancelling. This action cannot be undone.</p>
      <label>
        Reason for cancellation
        <Textarea
          required
          maxLength={MAX_BOOKING_REASON_LENGTH}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
      </label>
      <div className="booking-actions">
        <Button
          variant="secondary"
          type="button"
          disabled={busy}
          onClick={() => {
            setOpen(false);
            setReason("");
          }}
        >
          Keep request
        </Button>
        <Button
          variant="primary"
          type="submit"
          disabled={busy || !reason.trim()}
        >
          {busy ? "Cancelling…" : "Confirm cancellation"}
        </Button>
      </div>
    </form>
  );
}

const dateKey = (year: number, month: number, day: number) =>
  `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

const shortDate = (value: string) => formatEnPhDate(new Date(value));

function AdminBookingList() {
  const { notifyError } = useNotifications();
  const [status, setStatus] = useState<BookingStatus | "all">("all");

  const [month, setMonth] = useState(() => {
    const now = new Date();

    return new Date(now.getFullYear(), now.getMonth(), 1);
  });

  const [day, setDay] = useState<string | undefined>();
  const [items, setItems] = useState<BookingRequest[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadedKey, setLoadedKey] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [calendarError, setCalendarError] = useState("");
  const [calendarLoading, setCalendarLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const statusFilter = status === "all" ? undefined : status;
  const monthKey = dateKey(month.getFullYear(), month.getMonth(), 1).slice(
    0,
    7,
  );
  const scope = JSON.stringify([statusFilter ?? null, day ?? null]);
  const pagination = usePagination(scope);
  const requestKey = JSON.stringify([scope, pagination.cursor]);
  const currentScope = useRef(requestKey);
  currentScope.current = requestKey;

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    setItems([]);
    getAdminBookingRequestsPage({
      status: statusFilter,
      preferredDate: day,
      cursor: pagination.cursor ?? undefined,
    })
      .then((result) => {
        if (active && currentScope.current === requestKey) {
          setItems(result.bookingRequests);
          setNextCursor(result.nextCursor);
          setLoadedKey(requestKey);
        }
      })
      .catch((cause) => {
        if (active && currentScope.current === requestKey)
          setError(notifyError(cause, "Unable to load requests."));
      })
      .finally(() => {
        if (active && currentScope.current === requestKey) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [statusFilter, day, requestKey, pagination.cursor, revision, notifyError]);
  useEffect(() => {
    let active = true;
    setCalendarError("");
    setCalendarLoading(true);
    setCounts({});
    getBookingRequestCalendar(monthKey, statusFilter)
      .then((result) => {
        if (active)
          setCounts(
            Object.fromEntries(
              result.dailyCounts.map((entry) => [
                entry.preferredDate,
                entry.count,
              ]),
            ),
          );
      })
      .catch((cause) => {
        if (active) {
          setCalendarError(notifyError(cause, "Unable to load calendar."));
        }
      })
      .finally(() => {
        if (active) setCalendarLoading(false);
      });

    return () => {
      active = false;
    };
  }, [monthKey, statusFilter, revision, notifyError]);

  return (
    <div className="booking-admin">
      <PageHeader
        title="Booking requests"
        description="Review requests and follow up on event details."
      />
      <Tabs
        className="booking-filter"
        variant="segmented"
        role="group"
        aria-label="Filter requests by status"
        items={[
          { value: "all", label: "All" },
          ...Object.entries(labels).map(([value, label]) => ({ value, label })),
        ]}
        active={status}
        onChange={(value) => setStatus(value as BookingStatus | "all")}
      />
      <MonthCalendar
        className="booking-calendar"
        month={monthKey}
        onMonthChange={(value) => {
          const [year, monthNumber] = value.split("-").map(Number);
          setMonth(new Date(year, monthNumber - 1, 1));
        }}
        selectedDate={day}
        onDateSelect={(date) =>
          setDay((current) => (current === date ? undefined : date))
        }
        counts={counts}
        countLabel="request"
        loading={calendarLoading}
        caption={
          <>
            Requests by requested event date
            {statusFilter ? ` · ${labels[statusFilter]}` : ""}
          </>
        }
        error={
          calendarError && (
            <>
              {calendarError}{" "}
              <Button
                variant="secondary"
                onClick={() => setRevision((value) => value + 1)}
              >
                Try again
              </Button>
            </>
          )
        }
      />
      <Panel
        as="section"
        className="booking-table-panel"
        aria-labelledby="booking-requests-title"
      >
        <div className="booking-table-head">
          <div>
            <h2 id="booking-requests-title">Requests</h2>
            <p>
              {day ? preferredDateLabel(day) : "All dates"} ·{" "}
              {status === "all" ? "All statuses" : labels[status]} · Newest
              first
            </p>
          </div>
          {day && (
            <Button
              variant="secondary"
              type="button"
              onClick={() => setDay(undefined)}
            >
              Clear selected date
            </Button>
          )}
        </div>
        {loading || loadedKey !== requestKey ? (
          <p role="status">Loading requests…</p>
        ) : !items.length && !error ? (
          <p>No requests match these filters.</p>
        ) : (
          <div className="booking-table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Requested ↓</th>
                  <th>Requested dates</th>
                  <th>Event / package</th>
                  <th>Contact person</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr
                    key={item.id}
                    onClick={() =>
                      navigateWorkspace(adminBookingRequestPath(item.id))
                    }
                  >
                    <td>
                      <Button
                        variant="secondary"
                        type="button"
                        className="booking-row-button"
                        onClick={(event) => {
                          event.stopPropagation();
                          navigateWorkspace(adminBookingRequestPath(item.id));
                        }}
                        aria-label={`View request for ${bookingRequestLabel(item.eventType, item.eventDays[0]?.date ?? null)} · ${item.inquiryDetails.contact.name}`}
                      >
                        {shortDate(item.submittedAt)}{" "}
                        <span aria-hidden="true">↗</span>
                      </Button>
                    </td>
                    <td>{requestedSummary(item)}</td>
                    <td>
                      {item.eventType}
                      <small>
                        {Array.from(
                          new Set(
                            item.eventDays.flatMap((day) =>
                              day.packageName ? [day.packageName] : [],
                            ),
                          ),
                        ).join(", ") || "No catalog package selected"}
                      </small>
                    </td>
                    <td>{item.inquiryDetails.contact.name}</td>
                    <td>
                      <BookingStatusBadge
                        status={item.status}
                        milestone={item.salesMilestone}
                        eventDays={item.eventDays}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {error && (
          <p role="alert">
            {error}{" "}
            <Button
              variant="secondary"
              type="button"
              onClick={() => setRevision((value) => value + 1)}
            >
              Try again
            </Button>
          </p>
        )}
        <div className="booking-table-footer">
          <span>
            Showing {items.length} {items.length === 1 ? "request" : "requests"}
          </span>
          <Pagination
            page={pagination.page}
            hasNextPage={loadedKey === requestKey && !!nextCursor}
            onPrevious={pagination.previous}
            onNext={() => nextCursor && pagination.next(nextCursor)}
            pending={loading || loadedKey !== requestKey}
          />
          <span>Preferred dates are not reserved.</span>
        </div>
      </Panel>
    </div>
  );
}
