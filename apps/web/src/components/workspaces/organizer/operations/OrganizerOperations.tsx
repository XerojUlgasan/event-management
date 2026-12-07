import { inquiryTerminalState } from "@event-management/contracts/booking-requests";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
  type SubmitEvent,
} from "react";
import { calendarDateInTimeZone } from "@event-management/contracts/calendar-date";
import type {
  InquiryCatalogItem,
  InquiryFilter,
  InquiryReply,
} from "@event-management/contracts/inquiry-desk";
import { MAX_MESSAGE_BODY_LENGTH } from "@event-management/contracts/limits/messages";
import {
  ActionLink,
  Avatar,
  Badge,
  Button,
  Dialog,
  Drawer,
  FormField,
  Icon,
  Input,
  Markdown,
  MonthCalendar,
  Panel,
  Pagination,
  Textarea,
  Tabs,
  Toast,
} from "@event-management/ui";
import {
  clearInquiryWait,
  getOrganizerInquiries,
  getOrganizerInquiry,
  getOrganizerConversations,
  getOrganizerQuotation,
  getOrganizerQuotations,
  type OrganizerQuotation,
  getOrganizerSchedule,
  getOrganizerThread,
  replyToOrganizerThread,
} from "../../../../lib/data/booking-requests/organizer-operations";
import { ApiError } from "../../../../lib/http/request";
import { MessageImages } from "../../../messages/MessageImages";
import { ConversationContext } from "../../../messages/ConversationContext";
import { observedInquiryCustomerMessageId } from "../../../../lib/services/messages/observed-inquiry-message";
import { SharedCatalogCard } from "../../../messages/SharedCatalogCard";
import { QuotationEventScope } from "../../../quotations/QuotationEventScope";
import { Quotations as BookingQuotations } from "../../../quotations/Quotations";
import type {
  ChatConversation,
  ChatThread,
} from "../../../../lib/data/messages/conversations";
import {
  addSentMessages,
  mergePolledThread,
  prependOlder,
} from "../../../../lib/services/messages/merge-thread";
import { assertCursorMoved } from "../../../../lib/services/messages/older-page";
import {
  formatEnPh,
  formatEnPhDateTime,
} from "../../../../lib/utils/formatting/dates";
import { initialsFromName } from "../../../../lib/utils/formatting/name";
import "../../../../styles/messages/messages.css";
import "../../../../styles/workspaces/organizer/messages.css";
import "../../../../styles/workspaces/organizer/quotations.css";
import {
  organizerBookingHref,
  organizerConversationHref,
  organizerInquiryInboxHref,
  organizerMessagesLocation,
} from "../../../../lib/navigation/salikha-routes";
import {
  formatPesosFromMinor,
  formatSignedPesosFromMinor,
} from "../../../../lib/utils/formatting/money";
import { usePagination } from "../../../../lib/pagination/use-pagination";
import { useRealtimeThread } from "../../../../lib/services/messages/use-realtime-thread";
import {
  InquiryRecord,
  InquiryRows,
  InquiryScopeFacts,
  InquiryStatus,
} from "./OrganizerInquiryViews";
import { InquiryQuotations } from "./InquiryQuotations";
import { InquiryCatalogDialog } from "./InquiryCatalogDialog";
import InquiryConfirmationPanel from "./InquiryConfirmationPanel";
import InquiryWorkflowPanel from "./InquiryWorkflowPanel";
import { ScheduleAgenda } from "./ScheduleAgenda";

type Scope = { organizerSlug: string; workspaceHref: string };

type InquiryScope = { organizerId: string; workspaceHref: string };

type Section = "messages" | "quotations" | "calendar";

type InboxSelection = { kind: "conversation" | "inquiry"; id: string };

type InquiryDetail = Awaited<ReturnType<typeof getOrganizerInquiry>>;

function inboxSelection(
  inquiryId?: string | null,
  conversationId?: string | null,
): InboxSelection | null {
  if (inquiryId != null) return { kind: "inquiry", id: inquiryId };

  if (conversationId != null)
    return { kind: "conversation", id: conversationId };

  return null;
}

function selectionKey(selection: InboxSelection | null) {
  return selection ? `${selection.kind}:${selection.id}` : null;
}

function errorMessage(cause: unknown) {
  return cause instanceof Error
    ? cause.message
    : "Unable to complete the request.";
}

function useOperation<T>(
  load: () => Promise<T>,
  identity: string,
  retain = false,
  refresh = 0,
) {
  const [state, setState] = useState<{
    key: string;
    identity: string;
    data?: T;
    error?: string;
  }>();
  const [attempt, setAttempt] = useState(0);
  const key = JSON.stringify([identity, attempt, refresh]);

  const reload = useCallback(() => setAttempt((value) => value + 1), []);

  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => {
    let current = true;
    loadRef.current().then(
      (data) => {
        if (current) setState({ key, identity, data });
      },
      (cause: unknown) => {
        if (current)
          setState((previous) => ({
            key,
            identity,
            data:
              retain &&
              previous?.identity === identity &&
              !(
                cause instanceof ApiError &&
                [401, 403, 404].includes(cause.status)
              )
                ? previous.data
                : undefined,
            error: errorMessage(cause),
          }));
      },
    );

    return () => {
      current = false;
    };
  }, [key, identity, retain]);

  return {
    data:
      state?.key === key || (retain && state?.identity === identity)
        ? state?.data
        : undefined,
    error: state?.key === key ? state?.error : undefined,
    reload,
  };
}

function OperationResult<T>({
  operation,
  children,
}: {
  operation: { data?: T; error?: string; reload: () => void };
  children: (data: T) => ReactNode;
}) {
  return (
    <>
      {operation.error && (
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
      )}
      {operation.data
        ? children(operation.data)
        : !operation.error && <p role="status">Loading…</p>}
    </>
  );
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

const inquiryFilters = [
  { value: "all_open", label: "All open" },
  { value: "new", label: "New" },
  { value: "needs_reply", label: "Needs reply" },
  { value: "waiting", label: "Waiting on customer" },
  { value: "follow_up_due", label: "Follow-up due" },
  { value: "history", label: "History" },
] as const;

function InquiryList({
  organizerId,
  workspaceHref,
  selectedId,
  onNavigate,
  onPageChange,
  refresh,
}: InquiryScope & {
  selectedId?: string;
  onNavigate: (event: MouseEvent<HTMLAnchorElement>, id?: string) => void;
  onPageChange: () => void;
  refresh: number;
}) {
  const [filter, setFilter] = useState<InquiryFilter>("all_open");
  const page = usePagination(JSON.stringify([organizerId, filter]));

  const operation = useOperation(
    () => getOrganizerInquiries(organizerId, filter, page.cursor),
    JSON.stringify([organizerId, filter, page.cursor]),
    true,
    refresh,
  );

  const counts = operation.data?.counts;
  const [previousCounts, setPreviousCounts] = useState(counts);

  useEffect(() => {
    if (counts) setPreviousCounts(counts);
  }, [counts]);

  return (
    <div className="inquiry-list">
      <Tabs
        className="inquiry-filters"
        aria-label="Inquiry filters"
        items={inquiryFilters.map((item) => ({
          ...item,
          count: (counts ?? (operation.error ? undefined : previousCounts))?.[
            item.value
          ],
        }))}
        active={filter}
        onChange={(value) => {
          const next = inquiryFilters.find((item) => item.value === value);

          if (next) setFilter(next.value);
        }}
      />
      <OperationResult operation={operation}>
        {({ bookingRequests, nextCursor }) => (
          <>
            {bookingRequests.length ? (
              <InquiryRows
                inquiries={bookingRequests}
                selectedId={selectedId}
                hrefFor={(id) => organizerBookingHref(workspaceHref, id)}
                onOpen={onNavigate}
              />
            ) : (
              <p className="inquiry-empty">
                {page.page === 1
                  ? filter === "all_open"
                    ? "No open inquiries."
                    : "No inquiries match this filter."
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
    </div>
  );
}

function InquiryDetails({
  organizerId,
  organizerSlug,
  inquiry,
  canQuote,
  focusDate,
  onClose,
  onChange,
}: {
  organizerId: string;
  organizerSlug: string;
  inquiry: InquiryDetail;
  canQuote?: boolean;
  focusDate?: boolean;
  onClose: () => void;
  onChange: () => void;
}) {
  const [quoteOpen, setQuoteOpen] = useState(false);
  const [confirmationVersion, setConfirmationVersion] = useState(0);
  const [workflowVersion, setWorkflowVersion] = useState(0);
  const { bookingRequest, agreedScope, attention } = inquiry;
  const inquiryId = bookingRequest.id;

  function refreshConfirmation() {
    setConfirmationVersion((version) => version + 1);
    onChange();
  }

  return (
    <Drawer title="Event details" onClose={onClose} className="inquiry-drawer">
      <InquiryRecord inquiry={bookingRequest} agreedScope={agreedScope} />
      <InquiryWorkflowPanel
        key={`workflow-${workflowVersion}-${inquiryTerminalState(bookingRequest)}`}
        organizerId={organizerId}
        inquiryId={inquiryId}
        openDateCheck={focusDate}
        onChange={refreshConfirmation}
      />
      {canQuote && (
        <div className="inquiry-drawer-quotes">
          <Button
            variant="secondary"
            aria-expanded={quoteOpen}
            onClick={() => setQuoteOpen((value) => !value)}
          >
            {quoteOpen
              ? "Hide quotations"
              : attention?.closed || attention?.confirmed
                ? "View quotations"
                : "Prepare quote"}
          </Button>
          {quoteOpen && (
            <InquiryQuotations
              inquiry={bookingRequest}
              organizer={{ id: organizerId, slug: organizerSlug }}
              onChange={refreshConfirmation}
              readOnly={!!(attention?.closed || attention?.confirmed)}
            />
          )}
        </div>
      )}
      <InquiryConfirmationPanel
        key={`confirmation-${confirmationVersion}`}
        organizerId={organizerId}
        inquiryId={inquiryId}
        onChange={() => {
          setWorkflowVersion((version) => version + 1);
          onChange();
        }}
      />
    </Drawer>
  );
}

const inboxTimeOptions: Intl.DateTimeFormatOptions = {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
};

function OrganizerMessages({
  organizerId,
  organizerSlug,
  workspaceHref,
  conversationId,
  inquiryId,
  inquiryView,
  canQuote,
}: Scope &
  InquiryScope & {
    conversationId?: string;
    inquiryId?: string;
    inquiryView?: boolean;
    canQuote?: boolean;
  }) {
  const [selection, setSelection] = useState(() =>
    inboxSelection(inquiryId, conversationId),
  );

  const [showInquiries, setShowInquiries] = useState(!!inquiryView);
  const [readMessages, setReadMessages] = useState<Record<string, string>>({});
  const [openedThread, setOpenedThread] = useState<ChatConversation>();
  const [refresh, setRefresh] = useState(0);
  const inboxPane = useRef<HTMLElement>(null);
  const threadPane = useRef<HTMLElement>(null);
  const activeKey = selectionKey(selection);
  const activeConversationId =
    selection?.kind === "conversation"
      ? selection.id
      : selection && openedThread?.bookingRequestId === selection.id
        ? openedThread.id
        : undefined;
  const activeInquiryId =
    selection?.kind === "inquiry"
      ? selection.id
      : selection && openedThread?.id === selection.id
        ? (openedThread.bookingRequestId ?? undefined)
        : undefined;
  const previousKey = useRef(activeKey);
  const page = usePagination(organizerId);
  const inboxHref = showInquiries
    ? organizerInquiryInboxHref(workspaceHref)
    : `${workspaceHref}/messages`;

  const refreshInbox = useCallback(() => setRefresh((value) => value + 1), []);

  const operation = useOperation(
    () =>
      showInquiries
        ? Promise.resolve(undefined)
        : getOrganizerConversations(organizerId, page.cursor),
    JSON.stringify([organizerId, page.cursor, showInquiries]),
    true,
    refresh,
  );

  useEffect(() => {
    function restore() {
      const location = organizerMessagesLocation(window.location.search);
      setSelection(inboxSelection(location.inquiryId, location.conversationId));
      setShowInquiries(location.inquiryView);
    }

    window.addEventListener("popstate", restore);
    window.addEventListener("focus", refreshInbox);

    return () => {
      window.removeEventListener("popstate", restore);
      window.removeEventListener("focus", refreshInbox);
    };
  }, [refreshInbox]);

  useLayoutEffect(() => {
    const previous = previousKey.current;

    if (previous === activeKey) return;

    previousKey.current = activeKey;

    if (activeKey !== null) {
      threadPane.current?.focus({ preventScroll: true });

      return;
    }

    const row = Array.from(inboxPane.current?.querySelectorAll("a") ?? []).find(
      (link) => link.dataset.inboxSelection === previous,
    );

    (row ?? inboxPane.current)?.focus({ preventScroll: true });
  }, [activeKey]);

  function switchView(inquiries: boolean) {
    if (showInquiries === inquiries) return;

    const url = new URL(window.location.href);

    if (inquiries) url.searchParams.set("view", "inquiries");
    else if (url.searchParams.has("inquiry"))
      url.searchParams.set("view", "all");
    else url.searchParams.delete("view");

    // The inbox filter is independent of the open conversation and its draft.
    window.history.replaceState(window.history.state, "", url);
    setShowInquiries(inquiries);
  }

  function navigate(
    event: MouseEvent<HTMLAnchorElement>,
    next: InboxSelection | null,
  ) {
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

    if (
      selectionKey(next) === activeKey ||
      (next?.kind === "inquiry" && next.id === activeInquiryId) ||
      (next?.kind === "conversation" && next.id === activeConversationId)
    )
      return;

    const { href } = event.currentTarget;

    if (next === null) {
      if (window.history.state?.organizerMessagesFromInbox === inboxHref) {
        window.history.back();

        return;
      }

      window.history.replaceState(null, "", href);
    } else {
      window.history.pushState(
        selection === null ? { organizerMessagesFromInbox: inboxHref } : null,
        "",
        href,
      );
    }

    setSelection(next);
  }

  const noteRead = useCallback((conversation: ChatConversation) => {
    const { id, lastMessage } = conversation;
    setOpenedThread(conversation);

    // Keep the badge cleared for this snapshot only. A newer preview may be unread.
    if (!lastMessage) return;

    setReadMessages((previous) =>
      previous[id] === lastMessage.id
        ? previous
        : { ...previous, [id]: lastMessage.id },
    );
  }, []);

  return (
    <div className="organizer-messages">
      <div
        className="organizer-messages-layout"
        data-thread-open={selection !== null}
      >
        <section
          className="organizer-messages-inbox"
          aria-label="Conversations"
          tabIndex={-1}
          ref={inboxPane}
        >
          <Tabs
            className="organizer-inbox-views"
            aria-label="Inbox views"
            items={[
              { value: "all", label: "All conversations" },
              { value: "inquiries", label: "Inquiries" },
            ]}
            active={showInquiries ? "inquiries" : "all"}
            onChange={(value) => switchView(value === "inquiries")}
          />
          <div className="organizer-messages-list">
            {showInquiries ? (
              <InquiryList
                organizerId={organizerId}
                workspaceHref={workspaceHref}
                selectedId={activeInquiryId}
                onNavigate={(event, id) => {
                  if (id) navigate(event, { kind: "inquiry", id });
                }}
                onPageChange={() => inboxPane.current?.focus()}
                refresh={refresh}
              />
            ) : (
              <OperationResult operation={operation}>
                {(result) => {
                  if (!result) return null;

                  const { conversations, nextCursor } = result;

                  return (
                    <>
                      {conversations.length ? (
                        <ul>
                          {conversations.map((row) => {
                            const last = row.lastMessage;
                            const timestamp = last?.createdAt ?? row.updatedAt;
                            const date = new Date(timestamp);
                            const unread =
                              last && last.id === readMessages[row.id]
                                ? 0
                                : row.unreadCount;

                            return (
                              <li key={row.id}>
                                <a
                                  href={organizerConversationHref(
                                    workspaceHref,
                                    row.id,
                                  )}
                                  aria-current={
                                    activeConversationId === row.id
                                      ? "true"
                                      : undefined
                                  }
                                  data-conversation-id={row.id}
                                  data-inbox-selection={`conversation:${row.id}`}
                                  onClick={(event) =>
                                    navigate(event, {
                                      kind: "conversation",
                                      id: row.id,
                                    })
                                  }
                                >
                                  <span aria-hidden="true">
                                    <Avatar
                                      initials={initialsFromName(
                                        row.customerName,
                                      )}
                                      size="sm"
                                    />
                                  </span>
                                  <div className="organizer-message-preview">
                                    <div className="organizer-message-preview-top">
                                      <strong>{row.customerName}</strong>
                                      <time
                                        dateTime={timestamp}
                                        title={formatEnPhDateTime(date)}
                                      >
                                        {formatEnPh(date, inboxTimeOptions)}
                                      </time>
                                    </div>
                                    <span className="organizer-message-topic">
                                      {row.eventType ?? "General inquiry"}
                                    </span>
                                    <div className="organizer-message-preview-bottom">
                                      <span>
                                        {last?.body ||
                                          (last?.images?.length
                                            ? "Image attachment"
                                            : "No messages yet")}
                                      </span>
                                      {unread > 0 && (
                                        <Badge variant="counter" tone="accent">
                                          {unread}
                                          <span className="sr-only">
                                            {" "}
                                            unread
                                          </span>
                                        </Badge>
                                      )}
                                    </div>
                                  </div>
                                </a>
                              </li>
                            );
                          })}
                        </ul>
                      ) : (
                        <div className="organizer-messages-empty">
                          <h3>No conversations yet</h3>
                          <p>Messages from your storefront will appear here.</p>
                        </div>
                      )}
                      {(page.page > 1 || nextCursor) && (
                        <Pagination
                          label="Conversation pages"
                          page={page.page}
                          hasNextPage={nextCursor !== null}
                          onPrevious={() => {
                            inboxPane.current?.focus();
                            page.previous();
                          }}
                          onNext={() => {
                            inboxPane.current?.focus();
                            page.next(nextCursor);
                          }}
                        />
                      )}
                    </>
                  );
                }}
              </OperationResult>
            )}
          </div>
        </section>
        <section
          className="organizer-messages-main"
          aria-label="Conversation"
          tabIndex={-1}
          ref={threadPane}
        >
          {selection === null ? (
            <div className="organizer-messages-placeholder">
              <Icon name="message" size={26} />
              <h2>
                {showInquiries ? "Select an inquiry" : "Select a conversation"}
              </h2>
            </div>
          ) : (
            <>
              <a
                className="organizer-messages-back"
                href={inboxHref}
                onClick={(event) => navigate(event, null)}
              >
                <Icon name="arrow" size={16} />
                {showInquiries ? "Back to inquiries" : "Back to conversations"}
              </a>
              <OrganizerThread
                key={activeKey}
                selection={selection}
                organizerId={organizerId}
                organizerSlug={organizerSlug}
                canQuote={canQuote}
                onRead={noteRead}
                onReply={refreshInbox}
                refresh={refresh}
              />
            </>
          )}
        </section>
      </div>
    </div>
  );
}

type OrganizerThreadProps = {
  organizerId: string;
  organizerSlug: string;
  canQuote?: boolean;
  onRead: (conversation: ChatConversation) => void;
  onReply: () => void;
};

function OrganizerThread({
  selection,
  refresh,
  ...props
}: OrganizerThreadProps & { selection: InboxSelection; refresh: number }) {
  const { organizerId } = props;

  const operation = useOperation(
    async () => {
      if (!selection.id) throw new Error("This conversation is unavailable.");

      let inquiry: InquiryDetail | undefined;

      if (selection.kind === "inquiry")
        inquiry = await getOrganizerInquiry(organizerId, selection.id);

      const conversationId = inquiry ? inquiry.conversationId : selection.id;
      const thread = conversationId
        ? await getOrganizerThread(organizerId, conversationId)
        : null;
      const bookingId = thread?.conversation.bookingRequestId;

      if (!inquiry && bookingId) {
        try {
          const detail = await getOrganizerInquiry(organizerId, bookingId);

          if (detail.conversationId === conversationId) inquiry = detail;
        } catch (cause) {
          // A conversation can be linked to a draft outside the inquiry queue.
          if (!(cause instanceof ApiError) || cause.status !== 404) throw cause;
        }
      }

      return { thread, inquiry };
    },
    JSON.stringify([organizerId, selection]),
    true,
    refresh,
  );

  const [recordOpen, setRecordOpen] = useState(false);

  return (
    <OperationResult operation={operation}>
      {({ thread, inquiry }) =>
        thread ? (
          <OrganizerThreadContent
            key={thread.conversation.id}
            {...props}
            inquiry={inquiry}
            initialThread={thread}
          />
        ) : inquiry ? (
          <div className="organizer-messages-placeholder">
            <Icon name="clipboard" size={26} />
            <h2>{inquiry.bookingRequest.eventType || "Event inquiry"}</h2>
            <p>No conversation is linked to this inquiry.</p>
            <Button variant="secondary" onClick={() => setRecordOpen(true)}>
              Event details
            </Button>
            {recordOpen && (
              <InquiryDetails
                {...props}
                inquiry={inquiry}
                onChange={props.onReply}
                onClose={() => setRecordOpen(false)}
              />
            )}
          </div>
        ) : null
      }
    </OperationResult>
  );
}

function OrganizerThreadContent({
  organizerId,
  organizerSlug,
  canQuote,
  onRead,
  onReply,
  inquiry,
  initialThread,
}: OrganizerThreadProps & {
  inquiry?: InquiryDetail;
  initialThread: ChatThread;
}) {
  const id = initialThread.conversation.id;
  const attention = inquiry?.attention;
  const inquiryId = inquiry?.bookingRequest.id;
  const closed = attention?.closed;
  const confirmed = attention?.confirmed;
  const canWorkInquiry = !!inquiryId && !closed && !confirmed;

  const [visible, setVisible] = useState(
    () =>
      typeof document !== "undefined" && document.visibilityState === "visible",
  );

  useEffect(() => {
    const update = () => setVisible(document.visibilityState === "visible");

    document.addEventListener("visibilitychange", update);

    return () => document.removeEventListener("visibilitychange", update);
  }, []);

  useRealtimeThread({
    id,
    enabled: !!inquiryId && visible,
    admin: true,
    marksReadOnReload: true,
    onMessage: onReply,
    onRejoin: onReply,
  });

  const [thread, setThread] = useState(initialThread);
  const { conversation, messages, nextCursor } = thread;
  const detailsId = useId();
  const [details, setDetails] = useState<"brief" | "date">();
  const [quotationId, setQuotationId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [waitForReply, setWaitForReply] = useState(false);
  const [catalog, setCatalog] = useState(false);
  const [attached, setAttached] = useState<InquiryCatalogItem>();
  const [sending, setSending] = useState(false);
  const [clearingWait, setClearingWait] = useState(false);
  const [waitError, setWaitError] = useState("");
  const [error, setError] = useState("");
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderError, setOlderError] = useState("");
  const submission = useRef<{ id: string; reply?: InquiryReply }>(undefined);
  const pending = useRef(false);
  const localOnlyIds = useRef(new Set<string>());
  const composer = useRef<HTMLTextAreaElement>(null);
  const historyPane = useRef<HTMLDivElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const followLatest = useRef(true);
  const earlierButton = useRef<HTMLButtonElement>(null);
  const earlierPosition = useRef<{
    top: number;
    height: number;
    restoreFocus: boolean;
  } | null>(null);

  useEffect(() => {
    onRead?.(initialThread.conversation);
    setThread((previous) =>
      previous === initialThread
        ? previous
        : mergePolledThread(previous, initialThread, localOnlyIds.current)
            .thread,
    );

    for (const message of initialThread.messages)
      localOnlyIds.current.delete(message.id);
  }, [initialThread, onRead]);

  useLayoutEffect(() => {
    const pane = historyPane.current;

    if (!pane) return;

    const earlier = earlierPosition.current;

    if (earlier) {
      pane.scrollTop = earlier.top + pane.scrollHeight - earlier.height;

      if (earlier.restoreFocus)
        (earlierButton.current ?? pane).focus({ preventScroll: true });

      earlierPosition.current = null;
    } else if (followLatest.current) {
      pane.scrollTop = pane.scrollHeight;
    }
  }, [messages]);

  useEffect(() => {
    const pane = historyPane.current;
    const content = log.current;

    if (!pane || !content || typeof ResizeObserver === "undefined") return;

    const observer = new ResizeObserver(() => {
      if (followLatest.current) pane.scrollTop = pane.scrollHeight;
    });

    observer.observe(pane);
    observer.observe(content);

    return () => observer.disconnect();
  }, []);

  async function loadEarlier() {
    if (!nextCursor || loadingOlder) return;

    const restoreFocus = document.activeElement === earlierButton.current;
    setLoadingOlder(true);
    setOlderError("");

    try {
      const older = await getOrganizerThread(organizerId, id, nextCursor);
      assertCursorMoved(older.nextCursor, nextCursor);
      const pane = historyPane.current;

      if (pane) {
        earlierPosition.current = {
          top: pane.scrollTop,
          height: pane.scrollHeight,
          restoreFocus:
            restoreFocus &&
            (document.activeElement === document.body ||
              document.activeElement === earlierButton.current),
        };
      }

      setThread((previous) => prependOlder(previous, older));
      onRead?.(older.conversation);
    } catch (cause) {
      setOlderError(errorMessage(cause));
    } finally {
      setLoadingOlder(false);
    }
  }

  async function send(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();

    if ((!draft.trim() && !(canWorkInquiry && attached)) || pending.current)
      return;

    const form = event.currentTarget;

    const attempt = submission.current ?? {
      id: crypto.randomUUID(),
      reply:
        inquiryId || conversation.bookingRequestId
          ? {
              answeredCustomerMessageId:
                observedInquiryCustomerMessageId(conversation, messages) ??
                null,
              waitForReply: canWorkInquiry && waitForReply,
              catalogItem:
                canWorkInquiry && attached
                  ? { id: attached.id, kind: attached.kind }
                  : undefined,
            }
          : undefined,
    };

    submission.current = attempt;
    pending.current = true;
    setError("");
    setSending(true);

    try {
      const { message } = await replyToOrganizerThread(
        organizerId,
        id,
        draft.trim(),
        attempt.id,
        attempt.reply,
      );
      localOnlyIds.current.add(message.id);
      followLatest.current = true;
      setThread((previous) => addSentMessages(previous, [message]));
      setDraft("");
      setAttached(undefined);
      setWaitForReply(false);
      submission.current = undefined;
      onReply();
    } catch (cause) {
      setError(errorMessage(cause));

      if (inquiryId) onReply();
    } finally {
      pending.current = false;
      setSending(false);

      if (
        document.activeElement === document.body ||
        form.contains(document.activeElement)
      ) {
        composer.current?.focus({ preventScroll: true });
      }
    }
  }

  function draftChanged() {
    setError("");
    submission.current = undefined;
  }

  async function clearWait() {
    const waitingMessageId = attention?.waitingMessageId;

    if (!inquiryId || !waitingMessageId || clearingWait) return;

    setClearingWait(true);
    setWaitError("");

    try {
      await clearInquiryWait(organizerId, inquiryId, waitingMessageId);
    } catch (cause) {
      setWaitError(errorMessage(cause));
    } finally {
      setClearingWait(false);
      onReply();
    }
  }

  return (
    <div className="organizer-thread-details-layout">
      <div className="organizer-messages-thread">
        <header className="organizer-message-header">
          <div className="organizer-message-person">
            <span aria-hidden="true">
              <Avatar initials={initialsFromName(conversation.customerName)} />
            </span>
            <div>
              <h2>{conversation.customerName}</h2>
              <p>{conversation.eventType ?? "General inquiry"}</p>
            </div>
          </div>
          {(inquiry || conversation.bookingRequestId) && (
            <div className="organizer-message-actions">
              <Button
                variant="secondary"
                size="small"
                icon="info"
                aria-haspopup={inquiry ? "dialog" : undefined}
                aria-expanded={inquiry ? undefined : !!details}
                aria-controls={!inquiry && details ? detailsId : undefined}
                onClick={() =>
                  setDetails((current) =>
                    !inquiry && current ? undefined : "brief",
                  )
                }
              >
                Event details
              </Button>
            </div>
          )}
        </header>
        {inquiry && (
          <div className="organizer-inquiry-context">
            <div className="organizer-inquiry-facts">
              <InquiryStatus
                inquiry={inquiry.bookingRequest}
                attention={attention}
              />
              <InquiryScopeFacts
                inquiry={inquiry.bookingRequest}
                agreedScope={inquiry.agreedScope}
                compact
              />
            </div>
            {canWorkInquiry && (
              <Button
                variant="plain"
                size="small"
                aria-haspopup="dialog"
                onClick={() => setDetails("date")}
              >
                Check date and crew
              </Button>
            )}
          </div>
        )}

        <div
          ref={historyPane}
          onScroll={(event) => {
            const pane = event.currentTarget;
            followLatest.current =
              pane.scrollHeight - pane.scrollTop - pane.clientHeight < 16;
          }}
          className="organizer-message-history"
          tabIndex={0}
          role="region"
          aria-label="Message history"
        >
          {nextCursor && (
            <div className="organizer-message-earlier">
              <Button
                ref={earlierButton}
                variant="secondary"
                size="small"
                aria-busy={loadingOlder}
                aria-disabled={loadingOlder}
                onClick={() => void loadEarlier()}
              >
                {loadingOlder
                  ? "Loading earlier messages…"
                  : "Load earlier messages"}
              </Button>
              {olderError && <p role="alert">{olderError}</p>}
            </div>
          )}
          <div
            className="organizer-message-log"
            ref={log}
            role="log"
            aria-label="Conversation messages"
          >
            {!messages.length && <p>No messages in this conversation yet.</p>}
            {messages.map((message) => (
              <article
                key={message.id}
                data-message-id={message.id}
                data-organizer-reply={message.senderRole === "admin"}
                data-inquiry-update={message.inquiryMilestone || undefined}
              >
                <div className="organizer-message-meta">
                  <strong>
                    {message.senderRole === "customer"
                      ? conversation.customerName
                      : message.senderRole === "assistant"
                        ? "AI agent"
                        : message.senderName ||
                          conversation.organizerName ||
                          "Organizer"}
                  </strong>
                  <time dateTime={message.createdAt}>
                    {formatEnPhDateTime(new Date(message.createdAt))}
                  </time>
                </div>
                {message.body && (
                  <Markdown source={message.body} variant="message" />
                )}
                {(message.images?.length ?? 0) > 0 && (
                  <MessageImages message={message} />
                )}
                {message.sharedCatalog && (
                  <SharedCatalogCard
                    item={message.sharedCatalog}
                    organizerName={conversation.organizerName}
                  />
                )}
                {canQuote &&
                  conversation.bookingRequestId &&
                  message.quotationId && (
                    <Button
                      variant="secondary"
                      size="small"
                      onClick={() => setQuotationId(message.quotationId)}
                    >
                      View quotation
                    </Button>
                  )}
              </article>
            ))}
            {inquiry && sending && (
              <article data-organizer-reply="true">
                <strong>Sending…</strong>
                {draft.trim() && <p>{draft.trim()}</p>}
                {attached && (
                  <SharedCatalogCard
                    item={attached}
                    organizerName={conversation.organizerName}
                  />
                )}
              </article>
            )}
          </div>
        </div>

        {attention?.waitingMessageId && canWorkInquiry && (
          <div className="inquiry-toolbar inquiry-wait">
            <Button
              variant="secondary"
              size="small"
              pending={clearingWait}
              disabled={sending}
              onClick={() => void clearWait()}
            >
              Clear wait
            </Button>
            {waitError && <span role="alert">{waitError}</span>}
          </div>
        )}

        <form
          className="organizer-message-compose"
          onSubmit={(event) => void send(event)}
        >
          <FormField label="Reply">
            {(props) => (
              <Textarea
                {...props}
                ref={composer}
                name="reply"
                autoComplete="off"
                placeholder="Write a reply…"
                value={draft}
                rows={2}
                maxLength={MAX_MESSAGE_BODY_LENGTH}
                readOnly={sending}
                onChange={(event) => {
                  setDraft(event.target.value);
                  draftChanged();
                }}
              />
            )}
          </FormField>
          {error && (
            <Toast tone="danger" placement="inline">
              {error}
            </Toast>
          )}
          {canWorkInquiry && attached && (
            <div className="inquiry-attachment">
              <SharedCatalogCard
                item={attached}
                organizerName={conversation.organizerName}
              />
              <Button
                variant="secondary"
                size="small"
                disabled={sending}
                onClick={() => {
                  setAttached(undefined);
                  draftChanged();
                }}
              >
                Remove attachment
              </Button>
            </div>
          )}
          <div className="inquiry-toolbar inquiry-reply-actions">
            {canWorkInquiry && (
              <>
                <Button
                  variant="secondary"
                  size="small"
                  disabled={sending}
                  onClick={() => setCatalog(true)}
                >
                  Share from catalog
                </Button>
                <label className="inquiry-wait-label">
                  <Input
                    variant="plain"
                    name="waitForReply"
                    type="checkbox"
                    checked={waitForReply}
                    disabled={sending || clearingWait}
                    onChange={(event) => {
                      setWaitForReply(event.target.checked);
                      draftChanged();
                    }}
                  />
                  Wait for customer reply
                </label>
              </>
            )}
            <Button
              type="submit"
              disabled={
                (!draft.trim() && !(canWorkInquiry && attached)) || clearingWait
              }
              pending={sending}
            >
              {sending ? "Sending…" : error ? "Retry reply" : "Send reply"}
            </Button>
          </div>
        </form>
        {catalog && canWorkInquiry && inquiryId && (
          <InquiryCatalogDialog
            organizerId={organizerId}
            inquiryId={inquiryId}
            onClose={() => setCatalog(false)}
            onSelect={(item) => {
              setAttached(item);
              setCatalog(false);
              draftChanged();
            }}
          />
        )}
      </div>

      {details && inquiry && (
        <InquiryDetails
          organizerId={organizerId}
          organizerSlug={organizerSlug}
          canQuote={canQuote}
          inquiry={inquiry}
          focusDate={details === "date"}
          onChange={onReply}
          onClose={() => setDetails(undefined)}
        />
      )}
      {details && !inquiry && conversation.bookingRequestId && (
        <ConversationContext
          view="details"
          admin
          conversationId={id}
          bookingId={conversation.bookingRequestId}
          organizerId={organizerId}
          organizerName={conversation.organizerName}
          panelId={detailsId}
          onClose={() => setDetails(undefined)}
        />
      )}
      {canQuote && conversation.bookingRequestId && quotationId && (
        <Dialog title="Quotation" onClose={() => setQuotationId(null)}>
          <BookingQuotations
            bookingId={conversation.bookingRequestId}
            quotationId={quotationId}
            organizerId={organizerId}
            admin
          />
        </Dialog>
      )}
    </div>
  );
}

const quotationDate = new Intl.DateTimeFormat("en-PH", {
  dateStyle: "medium",
  timeZone: "Asia/Manila",
});

const quotationDateTime = new Intl.DateTimeFormat("en-PH", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Asia/Manila",
});

function QuotationStatus({ status }: Pick<OrganizerQuotation, "status">) {
  switch (status) {
    case "sent":
      return <Badge tone="success">Sent</Badge>;
    case "superseded":
      return <Badge>Superseded</Badge>;
    case "draft":
      return <Badge tone="warning">Legacy unsent</Badge>;
    default:
      return <Badge>{status}</Badge>;
  }
}

function QuotationDetail({
  selected,
  organizerSlug,
  workspaceHref,
  onClose,
}: Scope & { selected: OrganizerQuotation; onClose: () => void }) {
  const operation = useOperation(
    () => getOrganizerQuotation(organizerSlug, selected.id),
    selected.id,
  );

  return (
    <Drawer
      title={`Quotation version ${selected.version}`}
      className="organizer-quote-drawer"
      onClose={onClose}
    >
      <div className="organizer-quote-detail">
        <OperationResult operation={operation}>
          {(quote) => (
            <>
              <div className="organizer-quote-context">
                <h3>{quote.eventType || "Event inquiry"}</h3>
                <p>{quote.contactName || "Customer name unavailable"}</p>
                <div className="organizer-quote-status">
                  <QuotationStatus status={quote.status} />
                  {quote.sentAt ? (
                    <span>
                      Sent{" "}
                      <time dateTime={quote.sentAt}>
                        {quotationDateTime.format(new Date(quote.sentAt))}
                      </time>{" "}
                      (PHT)
                    </span>
                  ) : (
                    <span>No sent date recorded</span>
                  )}
                </div>
              </div>
              {quote.scope && <QuotationEventScope scope={quote.scope} />}
              <dl className="organizer-quote-amounts">
                <div>
                  <dt>Base amount</dt>
                  <dd>{formatPesosFromMinor(quote.baseAmountMinor)}</dd>
                </div>
                <div>
                  <dt>Quoted total</dt>
                  <dd>
                    <strong>{formatPesosFromMinor(quote.amountMinor)}</strong>
                  </dd>
                </div>
              </dl>
              <section>
                <h3>Additions and deductions</h3>
                {quote.items.length ? (
                  <ul className="organizer-quote-items" role="list">
                    {quote.items.map((item) => (
                      <li key={item.id}>
                        <span>{item.description}</span>
                        <strong>
                          {item.amountMinor === null
                            ? "Unpriced"
                            : formatSignedPesosFromMinor(
                                item.direction === "deduct"
                                  ? -item.amountMinor
                                  : item.amountMinor,
                              )}
                        </strong>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>No line items were saved for this version.</p>
                )}
              </section>
              {(quote.previousVersion !== null ||
                quote.revisionReason ||
                quote.supersededAt) && (
                <section className="organizer-quote-context">
                  <h3>Revision history</h3>
                  {quote.previousVersion !== null && (
                    <p>Revision of version {quote.previousVersion}</p>
                  )}
                  {quote.revisionReason && <p>{quote.revisionReason}</p>}
                  {quote.supersededAt && (
                    <p>
                      Superseded{" "}
                      <time dateTime={quote.supersededAt}>
                        {quotationDateTime.format(new Date(quote.supersededAt))}
                      </time>{" "}
                      (PHT)
                    </p>
                  )}
                </section>
              )}
              <div className="organizer-quote-actions">
                <ActionLink
                  href={organizerBookingHref(workspaceHref, quote.inquiryId)}
                >
                  View inquiry
                </ActionLink>
                {quote.conversationId && (
                  <ActionLink
                    href={organizerConversationHref(
                      workspaceHref,
                      quote.conversationId,
                    )}
                  >
                    Open conversation
                  </ActionLink>
                )}
              </div>
            </>
          )}
        </OperationResult>
      </div>
    </Drawer>
  );
}

function Quotations({ organizerSlug, workspaceHref }: Scope) {
  const page = usePagination(organizerSlug);
  const [selected, setSelected] = useState<OrganizerQuotation | null>(null);

  const operation = useOperation(
    () => getOrganizerQuotations(organizerSlug, page.cursor),
    `${organizerSlug}:${page.cursor ?? ""}`,
  );

  return (
    <div className="organizer-quotations">
      <OperationResult operation={operation}>
        {({ quotations, nextCursor }) => (
          <>
            {quotations.length ? (
              <Panel className="organizer-quote-list">
                <div
                  className="organizer-quote-columns organizer-quote-list-head"
                  aria-hidden="true"
                >
                  <span>Event and customer</span>
                  <span>Offer</span>
                  <span>Quoted total</span>
                  <span>Actions</span>
                </div>
                <ul aria-label="Quotation versions" role="list">
                  {quotations.map((quote) => (
                    <li
                      className="organizer-quote-columns organizer-quote-row"
                      key={quote.id}
                    >
                      <div className="organizer-quote-context">
                        <strong>{quote.eventType || "Event inquiry"}</strong>
                        <span>
                          {quote.contactName || "Customer name unavailable"}
                        </span>
                      </div>
                      <div className="organizer-quote-context">
                        <div className="organizer-quote-status">
                          <span>Version {quote.version}</span>
                          <QuotationStatus status={quote.status} />
                        </div>
                        {quote.sentAt && (
                          <span>
                            Sent{" "}
                            <time dateTime={quote.sentAt}>
                              {quotationDate.format(new Date(quote.sentAt))}
                            </time>
                          </span>
                        )}
                      </div>
                      <div className="organizer-quote-list-total">
                        <span className="organizer-quote-total-label">
                          Quoted total
                        </span>
                        <span className="sr-only organizer-quote-total-accessible">
                          Quoted total
                        </span>
                        <strong>
                          {formatPesosFromMinor(quote.amountMinor)}
                        </strong>
                      </div>
                      <div className="organizer-quote-actions">
                        <Button
                          variant="secondary"
                          size="small"
                          aria-haspopup="dialog"
                          aria-label={`View version ${quote.version} for ${quote.eventType || "event inquiry"}${quote.contactName ? `, ${quote.contactName}` : ""}`}
                          onClick={() => setSelected(quote)}
                        >
                          View version
                        </Button>
                        <ActionLink
                          href={organizerBookingHref(
                            workspaceHref,
                            quote.inquiryId,
                          )}
                        >
                          View inquiry
                        </ActionLink>
                      </div>
                    </li>
                  ))}
                </ul>
              </Panel>
            ) : (
              <Panel>
                <p>No quotations yet.</p>
              </Panel>
            )}
            <PageControls pagination={page} nextCursor={nextCursor} />
          </>
        )}
      </OperationResult>
      {selected && (
        <QuotationDetail
          key={selected.id}
          organizerSlug={organizerSlug}
          workspaceHref={workspaceHref}
          selected={selected}
          onClose={() => setSelected(null)}
        />
      )}
    </div>
  );
}

function Schedule({ organizerSlug, workspaceHref }: Scope) {
  const agendaId = useId();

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
    <div className="organizer-schedule">
      <div className="organizer-schedule-layout">
        <MonthCalendar
          month={month}
          onMonthChange={(value) => {
            setMonth(value);
            setSelectedDate("");
            // A rapid return to the previous month still needs a fresh result.
            operation.reload();
          }}
          selectedDate={selectedDate}
          onDateSelect={(value) =>
            setSelectedDate((current) => (value === current ? "" : value))
          }
          counts={counts}
          countLabel="scheduled event day"
          caption="Select a date to filter the agenda. Select it again to show the whole month."
          loading={!operation.data && !operation.error}
          error={
            operation.error && (
              <>
                {operation.error}{" "}
                <Button
                  variant="secondary"
                  size="small"
                  onClick={operation.reload}
                >
                  Try again
                </Button>
              </>
            )
          }
        />
        <Panel
          as="section"
          aria-labelledby={agendaId}
          title={<h2 id={agendaId}>Agenda</h2>}
        >
          {operation.data && (
            <ScheduleAgenda
              eventDays={operation.data.eventDays}
              selectedDate={selectedDate}
              workspaceHref={workspaceHref}
            />
          )}
        </Panel>
      </div>
    </div>
  );
}

export function OrganizerOperations({
  section,
  organizerSlug,
  organizerId,
  workspaceHref,
  inquiryId,
  conversationId,
  inquiryView,
  canQuote,
}: Scope &
  InquiryScope & {
    section: Section;
    inquiryId?: string;
    conversationId?: string;
    inquiryView?: boolean;
    canQuote?: boolean;
  }) {
  const scope = { organizerSlug, organizerId, workspaceHref };

  switch (section) {
    case "messages":
      return (
        <OrganizerMessages
          key={organizerSlug}
          conversationId={conversationId}
          inquiryId={inquiryId}
          inquiryView={inquiryView}
          canQuote={canQuote}
          {...scope}
        />
      );
    case "quotations":
      return <Quotations key={organizerSlug} {...scope} />;
    case "calendar":
      return <Schedule key={organizerSlug} {...scope} />;
  }
}
