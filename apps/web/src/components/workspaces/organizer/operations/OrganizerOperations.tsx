import {
  useEffect,
  useId,
  useRef,
  useState,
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
import {
  BookingStatusBadge,
  bookingDate,
} from "../../../booking-requests/BookingRequestDisplay";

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

function InquiryList({ organizerSlug, workspaceHref }: Scope) {
  const page = usePagination(organizerSlug);

  const operation = useOperation(
    () => getOrganizerInquiries(organizerSlug, page.cursor),
    `${organizerSlug}:${page.cursor ?? ""}`,
  );

  return (
    <OperationResult operation={operation}>
      {({ bookingRequests, nextCursor }) => (
        <div className="demo-stack">
          <DataTable
            label="Booking inquiries"
            emptyMessage="No booking inquiries yet."
            rows={bookingRequests}
            rowKey={(row) => row.id}
            columns={[
              {
                key: "event",
                header: "Event",
                cell: (row) => (
                  <a href={inquiryHref(workspaceHref, row.id)}>
                    {row.eventType}
                  </a>
                ),
              },
              {
                key: "customer",
                header: "Customer",
                cell: (row) => row.contactName,
              },
              {
                key: "date",
                header: "Requested date",
                cell: (row) => bookingDate(row.preferredDate),
              },
              {
                key: "status",
                header: "Status",
                cell: (row) => <BookingStatusBadge status={row.status} />,
              },
            ]}
          />
          <PageControls pagination={page} nextCursor={nextCursor} />
        </div>
      )}
    </OperationResult>
  );
}

function InquiryDetail({
  organizerSlug,
  workspaceHref,
  id,
}: Scope & { id: string }) {
  const operation = useOperation(
    () => getOrganizerInquiry(organizerSlug, id),
    `${organizerSlug}:${id}`,
  );

  return (
    <div className="demo-stack">
      <ActionLink href={`${workspaceHref}/bookings`}>
        Back to inquiries
      </ActionLink>
      <OperationResult operation={operation}>
        {({ bookingRequest: inquiry, conversationId }) => (
          <Panel title={inquiry.eventType}>
            <div className="demo-stack">
              <div>
                <BookingStatusBadge status={inquiry.status} />
              </div>
              <dl>
                <dt>Customer</dt>
                <dd>{inquiry.contactName}</dd>
                <dt>Phone number</dt>
                <dd>{inquiry.phoneNumber}</dd>
                <dt>Requested dates</dt>
                <dd>
                  {(
                    inquiry.requestedDays?.map(({ date }) => date) ?? [
                      inquiry.preferredDate,
                    ]
                  )
                    .map(bookingDate)
                    .join(", ")}
                </dd>
                {inquiry.packageName && (
                  <>
                    <dt>Package</dt>
                    <dd>{inquiry.packageName}</dd>
                  </>
                )}
                {inquiry.specialRequests && (
                  <>
                    <dt>Event details</dt>
                    <dd>{inquiry.specialRequests}</dd>
                  </>
                )}
              </dl>
              {conversationId && (
                <div>
                  <ActionLink
                    variant="solid"
                    href={messageHref(workspaceHref, conversationId)}
                  >
                    Open conversation
                  </ActionLink>
                </div>
              )}
            </div>
          </Panel>
        )}
      </OperationResult>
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
      return inquiryId ? (
        <InquiryDetail key={inquiryId} id={inquiryId} {...scope} />
      ) : (
        <InquiryList key={organizerSlug} {...scope} />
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
