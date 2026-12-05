import {
  useEffect,
  useId,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
  type SubmitEvent,
} from "react";
import { calendarDateInTimeZone } from "@event-management/contracts/calendar-date";
import { MAX_MESSAGE_BODY_LENGTH } from "@event-management/contracts/limits/messages";
import {
  ActionLink,
  Badge,
  Button,
  DataTable,
  FormField,
  Icon,
  MonthCalendar,
  Panel,
  Pagination,
  Textarea,
  Toast,
} from "@event-management/ui";
import {
  getOrganizerInquiries,
  getOrganizerInquiry,
  getOrganizerConversations,
  getOrganizerQuotations,
  getOrganizerSchedule,
  getOrganizerThread,
  replyToOrganizerThread,
} from "../../../../lib/data/booking-requests/organizer-operations";
import { ConversationContext } from "../../../messages/ConversationContext";
import "../../../../styles/messages/messages.css";
import { usePagination } from "../../../../lib/pagination/use-pagination";
import { bookingDate } from "../../../booking-requests/BookingRequestDisplay";
import { organizerWorkspaceSegments } from "../../../../lib/navigation/salikha-routes";
import { InquiryRecord, InquiryRows } from "./OrganizerInquiryViews";

type Scope = { organizerSlug: string; workspaceHref: string };

type Section = "bookings" | "messages" | "quotations" | "calendar";

function messageHref(workspaceHref: string, id: string) {
  return `${workspaceHref}/messages?conversation=${encodeURIComponent(id)}`;
}

function inquiryHref(workspaceHref: string, id: string) {
  return `${workspaceHref}/bookings/${encodeURIComponent(id)}`;
}

function errorMessage(cause: unknown) {
  return cause instanceof Error
    ? cause.message
    : "Unable to complete the request.";
}

function useOperation<T>(load: () => Promise<T>, identity: string) {
  const [state, setState] = useState<{
    key: string;
    data?: T;
    error?: string;
  }>();
  const [attempt, setAttempt] = useState(0);
  const key = JSON.stringify([identity, attempt]);
  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => {
    let current = true;
    loadRef.current().then(
      (data) => {
        if (current) setState({ key, data });
      },
      (cause: unknown) => {
        if (current) setState({ key, error: errorMessage(cause) });
      },
    );

    return () => {
      current = false;
    };
  }, [key]);

  return {
    ...(state?.key === key ? state : {}),
    reload: () => setAttempt((value) => value + 1),
  };
}

function OperationResult<T>({
  operation,
  children,
}: {
  operation: { data?: T; error?: string; reload: () => void };
  children: (data: T) => ReactNode;
}) {
  if (operation.error)
    return (
      <div className="demo-stack">
        <Toast tone="danger" placement="inline">
          {operation.error}
        </Toast>
        <div>
          <Button variant="secondary" onClick={operation.reload}>
            Try again
          </Button>
        </div>
      </div>
    );

  if (!operation.data) return <p role="status">Loading…</p>;

  return children(operation.data);
}

function PageControls({
  pagination,
  nextCursor,
}: {
  pagination: ReturnType<typeof usePagination>;
  nextCursor: string | null;
}) {
  if (pagination.page === 1 && !nextCursor) return null;

  return (
    <Pagination
      page={pagination.page}
      hasNextPage={nextCursor !== null}
      onPrevious={pagination.previous}
      onNext={() => pagination.next(nextCursor)}
    />
  );
}

function InquiryList({
  organizerSlug,
  workspaceHref,
  selectedId,
  onNavigate,
  onPageChange,
}: Scope & {
  selectedId?: string;
  onNavigate: (event: MouseEvent<HTMLAnchorElement>, id?: string) => void;
  onPageChange: () => void;
}) {
  const page = usePagination(organizerSlug);

  const operation = useOperation(
    () => getOrganizerInquiries(organizerSlug, page.cursor),
    JSON.stringify([organizerSlug, page.cursor]),
  );

  return (
    <Panel className="inquiry-list">
      <OperationResult operation={operation}>
        {({ bookingRequests, nextCursor }) => (
          <>
            {bookingRequests.length ? (
              <InquiryRows
                inquiries={bookingRequests}
                selectedId={selectedId}
                hrefFor={(id) => inquiryHref(workspaceHref, id)}
                onOpen={onNavigate}
              />
            ) : (
              <p className="inquiry-empty">
                {page.page === 1
                  ? "No inquiries yet."
                  : "No inquiries on this page."}
              </p>
            )}
            {(page.page > 1 || nextCursor) && (
              <Pagination
                label="Inquiry pages"
                page={page.page}
                hasNextPage={nextCursor !== null}
                onPrevious={() => {
                  onPageChange();
                  page.previous();
                }}
                onNext={() => {
                  onPageChange();
                  page.next(nextCursor);
                }}
              />
            )}
          </>
        )}
      </OperationResult>
    </Panel>
  );
}

function InquiryDetail({
  organizerSlug,
  workspaceHref,
  id,
  onBack,
}: Scope & {
  id: string;
  onBack: (event: MouseEvent<HTMLAnchorElement>) => void;
}) {
  const operation = useOperation(
    () => getOrganizerInquiry(organizerSlug, id),
    JSON.stringify([organizerSlug, id]),
  );

  return (
    <Panel className="inquiry-detail">
      <a
        className="inquiry-back"
        href={`${workspaceHref}/bookings`}
        onClick={onBack}
      >
        <Icon className="inquiry-back-icon" name="chevron" size={16} />
        Back to inquiries
      </a>
      <OperationResult operation={operation}>
        {({ bookingRequest, conversationId }) => (
          <InquiryRecord
            inquiry={bookingRequest}
            conversationHref={
              conversationId
                ? messageHref(workspaceHref, conversationId)
                : undefined
            }
          />
        )}
      </OperationResult>
    </Panel>
  );
}

function OrganizerInquiries({
  organizerSlug,
  workspaceHref,
  inquiryId,
}: Scope & { inquiryId?: string }) {
  const [selectedId, setSelectedId] = useState(inquiryId);
  const previousId = useRef(inquiryId);
  const queue = useRef<HTMLDivElement>(null);
  const detail = useRef<HTMLElement>(null);
  const listHref = `${workspaceHref}/bookings`;

  useEffect(() => {
    function restoreSelection() {
      const path = window.location.pathname;

      if (path === listHref || path.startsWith(`${listHref}/`))
        setSelectedId(organizerWorkspaceSegments(path)[2]);
    }

    // Read the URL once as well, in case the island hydrated after traversal.
    restoreSelection();
    window.addEventListener("popstate", restoreSelection);

    return () => window.removeEventListener("popstate", restoreSelection);
  }, [listHref]);

  useEffect(() => {
    const previous = previousId.current;
    previousId.current = selectedId;

    if (previous === selectedId) return;

    if (selectedId) {
      detail.current?.focus({ preventScroll: true });
      detail.current?.scrollIntoView({ block: "start", behavior: "instant" });
    } else {
      const row = document.getElementById(`inquiry-view-${previous}`);
      (row ?? queue.current)?.focus();
    }
  }, [selectedId]);

  function navigate(event: MouseEvent<HTMLAnchorElement>, id?: string) {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return;

    event.preventDefault();

    if (id === selectedId) return;

    window.history.pushState(null, "", event.currentTarget.href);
    setSelectedId(id);
  }

  return (
    <div className="organizer-inquiries">
      <div className="inquiry-layout" data-detail-open={Boolean(selectedId)}>
        <div
          className="inquiry-queue"
          ref={queue}
          tabIndex={-1}
          role="region"
          aria-label="Inquiry queue"
        >
          <InquiryList
            organizerSlug={organizerSlug}
            workspaceHref={workspaceHref}
            selectedId={selectedId}
            onNavigate={navigate}
            onPageChange={() => queue.current?.focus()}
          />
        </div>
        {selectedId && (
          <section
            className="inquiry-selection"
            ref={detail}
            tabIndex={-1}
            aria-label="Inquiry details"
          >
            <InquiryDetail
              key={selectedId}
              organizerSlug={organizerSlug}
              workspaceHref={workspaceHref}
              id={selectedId}
              onBack={navigate}
            />
          </section>
        )}
      </div>
    </div>
  );
}

function ConversationList({ organizerSlug, workspaceHref }: Scope) {
  const page = usePagination(organizerSlug);

  const operation = useOperation(
    () => getOrganizerConversations(organizerSlug, page.cursor),
    `${organizerSlug}:${page.cursor ?? ""}`,
  );

  return (
    <OperationResult operation={operation}>
      {({ conversations, nextCursor }) => (
        <div className="demo-stack">
          <DataTable
            label="Conversations"
            emptyMessage="No conversations yet."
            rows={conversations}
            rowKey={(row) => row.id}
            columns={[
              {
                key: "customer",
                header: "Customer",
                cell: (row) => (
                  <a href={messageHref(workspaceHref, row.id)}>
                    {row.customerName}
                  </a>
                ),
              },
              {
                key: "event",
                header: "Event",
                cell: (row) => row.eventType ?? "General inquiry",
              },
              {
                key: "last-message",
                header: "Last message",
                cell: (row) =>
                  row.lastMessage?.body.slice(0, 100) ?? "No messages",
              },
              {
                key: "unread",
                header: "Unread",
                cell: (row) => row.unreadCount,
              },
            ]}
          />
          <PageControls pagination={page} nextCursor={nextCursor} />
        </div>
      )}
    </OperationResult>
  );
}

function OrganizerThread({
  organizerSlug,
  workspaceHref,
  id,
}: Scope & { id: string }) {
  const page = usePagination(`${organizerSlug}:${id}`);

  const operation = useOperation(
    () => getOrganizerThread(organizerSlug, id, page.cursor),
    `${organizerSlug}:${id}:${page.cursor ?? ""}`,
  );

  const detailsId = useId();
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const requestId = useRef<string | undefined>(undefined);

  async function send(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!draft.trim() || sending) return;

    const idempotencyKey = requestId.current ?? crypto.randomUUID();
    requestId.current = idempotencyKey;
    setError("");
    setSending(true);

    try {
      await replyToOrganizerThread(
        organizerSlug,
        id,
        draft.trim(),
        idempotencyKey,
      );
      setDraft("");
      requestId.current = undefined;
      page.reset();
      operation.reload();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="demo-stack">
      <div>
        <ActionLink href={`${workspaceHref}/messages`}>
          Back to messages
        </ActionLink>
      </div>
      <OperationResult operation={operation}>
        {({ conversation, messages, nextCursor }) => (
          <div className="organizer-thread-details-layout">
            <Panel
              title={conversation.customerName}
              description={conversation.eventType ?? "General inquiry"}
            >
              <div className="demo-stack">
                {conversation.bookingRequestId && (
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="plain"
                      size="icon"
                      icon="info"
                      aria-label="Event details"
                      aria-expanded={detailsOpen}
                      aria-controls={detailsId}
                      onClick={() => setDetailsOpen((value) => !value)}
                    />
                    <ActionLink
                      href={inquiryHref(
                        workspaceHref,
                        conversation.bookingRequestId,
                      )}
                    >
                      View inquiry
                    </ActionLink>
                  </div>
                )}
                <PageControls pagination={page} nextCursor={nextCursor} />
                <div
                  className="demo-stack"
                  role="log"
                  aria-label="Conversation messages"
                >
                  {messages.map((message) => (
                    <article className="demo-record" key={message.id}>
                      <strong>
                        {message.senderRole === "customer"
                          ? conversation.customerName
                          : message.senderRole === "assistant"
                            ? "AI agent"
                            : "Organizer"}
                      </strong>
                      <p className="whitespace-pre-wrap">{message.body}</p>
                    </article>
                  ))}
                </div>
                <form
                  className="demo-stack"
                  onSubmit={(event) => void send(event)}
                >
                  <FormField label="Reply">
                    {(props) => (
                      <Textarea
                        {...props}
                        value={draft}
                        rows={3}
                        maxLength={MAX_MESSAGE_BODY_LENGTH}
                        disabled={sending}
                        onChange={(event) => {
                          setDraft(event.target.value);
                          requestId.current = undefined;
                        }}
                      />
                    )}
                  </FormField>
                  {error && (
                    <Toast tone="danger" placement="inline">
                      {error}
                    </Toast>
                  )}
                  <div>
                    <Button type="submit" disabled={sending || !draft.trim()}>
                      {sending ? "Sending…" : "Send reply"}
                    </Button>
                  </div>
                </form>
              </div>
            </Panel>
            {detailsOpen && conversation.bookingRequestId && (
              <ConversationContext
                view="details"
                admin
                conversationId={id}
                bookingId={conversation.bookingRequestId}
                organizerSlug={organizerSlug}
                organizerName={conversation.organizerName}
                panelId={detailsId}
                onClose={() => setDetailsOpen(false)}
              />
            )}
          </div>
        )}
      </OperationResult>
    </div>
  );
}

function Quotations({ organizerSlug, workspaceHref }: Scope) {
  const page = usePagination(organizerSlug);

  const operation = useOperation(
    () => getOrganizerQuotations(organizerSlug, page.cursor),
    `${organizerSlug}:${page.cursor ?? ""}`,
  );

  return (
    <OperationResult operation={operation}>
      {({ quotations, nextCursor }) => (
        <div className="demo-stack">
          <DataTable
            label="Quotations"
            emptyMessage="No quotations yet."
            rows={quotations}
            rowKey={(row) => row.id}
            columns={[
              {
                key: "event",
                header: "Event",
                cell: (row) => (
                  <a href={inquiryHref(workspaceHref, row.inquiryId)}>
                    {row.eventType ?? "Event inquiry"}
                  </a>
                ),
              },
              {
                key: "contact",
                header: "Customer",
                cell: (row) => row.contactName,
              },
              { key: "version", header: "Version", cell: (row) => row.version },
              {
                key: "total",
                header: "Total",
                cell: (row) =>
                  new Intl.NumberFormat("en-PH", {
                    style: "currency",
                    currency: row.currency,
                  }).format(row.amountMinor / 100),
              },
              {
                key: "status",
                header: "Status",
                cell: (row) => (
                  <Badge className="capitalize">{row.status}</Badge>
                ),
              },
            ]}
          />
          <PageControls pagination={page} nextCursor={nextCursor} />
        </div>
      )}
    </OperationResult>
  );
}

function Schedule({ organizerSlug, workspaceHref }: Scope) {
  const [month, setMonth] = useState(() =>
    calendarDateInTimeZone(new Date(), "Asia/Manila").slice(0, 7),
  );

  const [selectedDate, setSelectedDate] = useState("");

  const operation = useOperation(
    () => getOrganizerSchedule(organizerSlug, month),
    `${organizerSlug}:${month}`,
  );

  const counts: Record<string, number> = {};

  for (const { day } of operation.data?.eventDays ?? [])
    counts[day] = (counts[day] ?? 0) + 1;

  return (
    <div className="demo-grid">
      <MonthCalendar
        month={month}
        onMonthChange={(value) => {
          setMonth(value);
          setSelectedDate("");
        }}
        selectedDate={selectedDate}
        onDateSelect={(value) =>
          setSelectedDate(value === selectedDate ? "" : value)
        }
        counts={counts}
        countLabel="event"
      />
      <Panel
        title={selectedDate ? bookingDate(selectedDate) : "Scheduled events"}
      >
        <OperationResult operation={operation}>
          {({ eventDays }) => {
            const visible = eventDays.filter(
              ({ day }) => !selectedDate || day === selectedDate,
            );

            if (!visible.length)
              return <p>No events scheduled for this selection.</p>;

            return (
              <div className="demo-stack">
                {visible.map((day) => {
                  const time = new Intl.DateTimeFormat("en-PH", {
                    timeStyle: "short",
                    timeZone: day.timeZone ?? "Asia/Manila",
                  });

                  return (
                    <article className="demo-record" key={day.id}>
                      <strong>
                        <a href={inquiryHref(workspaceHref, day.inquiryId)}>
                          {day.eventType ?? "Event inquiry"}
                        </a>
                      </strong>
                      <p>
                        {bookingDate(day.day)} ·{" "}
                        {time.formatRange(
                          new Date(day.startsAt),
                          new Date(day.endsAt),
                        )}
                      </p>
                      <p>{day.contactName}</p>
                    </article>
                  );
                })}
              </div>
            );
          }}
        </OperationResult>
      </Panel>
    </div>
  );
}

export function OrganizerOperations({
  section,
  organizerSlug,
  workspaceHref,
  inquiryId,
  conversationId,
}: Scope & { section: Section; inquiryId?: string; conversationId?: string }) {
  const scope = { organizerSlug, workspaceHref };

  switch (section) {
    case "bookings":
      return (
        <OrganizerInquiries
          key={workspaceHref}
          inquiryId={inquiryId}
          {...scope}
        />
      );
    case "messages":
      return conversationId ? (
        <OrganizerThread key={conversationId} id={conversationId} {...scope} />
      ) : (
        <ConversationList key={organizerSlug} {...scope} />
      );
    case "quotations":
      return <Quotations key={organizerSlug} {...scope} />;
    case "calendar":
      return <Schedule key={organizerSlug} {...scope} />;
  }
}
