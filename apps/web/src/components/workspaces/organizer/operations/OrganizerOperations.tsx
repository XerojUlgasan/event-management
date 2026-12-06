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
import { MAX_MESSAGE_BODY_LENGTH } from "@event-management/contracts/limits/messages";
import {
  ActionLink,
  Avatar,
  Badge,
  Button,
  DataTable,
  Drawer,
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
  getOrganizerQuotation,
  getOrganizerQuotations,
  type OrganizerQuotation,
  getOrganizerSchedule,
  getOrganizerThread,
  replyToOrganizerThread,
  updateOrganizerConversationAi,
} from "../../../../lib/data/booking-requests/organizer-operations";
import { ConversationContext } from "../../../messages/ConversationContext";
import { MessageAiSwitch } from "../../../messages/MessageAiSwitch";
import { MessageImages } from "../../../messages/MessageImages";
import type {
  ChatConversation,
  ChatThread,
} from "../../../../lib/data/messages/conversations";
import {
  addSentMessages,
  mergeAiStateByVersion,
  mergeThread,
  prependOlder,
} from "../../../../lib/services/messages/merge-thread";
import { ApiError } from "../../../../lib/http/request";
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
  organizerRecordSelection,
  organizerWorkspaceSegments,
} from "../../../../lib/navigation/salikha-routes";
import {
  formatPesosFromMinor,
  formatSignedPesosFromMinor,
} from "../../../../lib/utils/formatting/money";
import { usePagination } from "../../../../lib/pagination/use-pagination";
import { InquiryRecord, InquiryRows } from "./OrganizerInquiryViews";
import { ScheduleAgenda } from "./ScheduleAgenda";

type Scope = { organizerSlug: string; workspaceHref: string };

type InquiryScope = { organizerId: string; workspaceHref: string };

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
  organizerId,
  workspaceHref,
  selectedId,
  onNavigate,
  onPageChange,
}: InquiryScope & {
  selectedId?: string;
  onNavigate: (event: MouseEvent<HTMLAnchorElement>, id?: string) => void;
  onPageChange: () => void;
}) {
  const page = usePagination(organizerId);

  const operation = useOperation(
    () => getOrganizerInquiries(organizerId, page.cursor),
    JSON.stringify([organizerId, page.cursor]),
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
  organizerId,
  workspaceHref,
  id,
  onBack,
}: InquiryScope & {
  id: string;
  onBack: (event: MouseEvent<HTMLAnchorElement>) => void;
}) {
  const operation = useOperation(
    () => getOrganizerInquiry(organizerId, id),
    JSON.stringify([organizerId, id]),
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
  organizerId,
  workspaceHref,
  inquiryId,
}: InquiryScope & { inquiryId?: string }) {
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
            organizerId={organizerId}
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
              organizerId={organizerId}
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

const inboxTimeOptions: Intl.DateTimeFormatOptions = {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
};

function OrganizerMessages({
  organizerId,
  workspaceHref,
  conversationId,
  canToggleAi,
}: InquiryScope & { conversationId?: string; canToggleAi: boolean }) {
  const [activeId, setActiveId] = useState(conversationId ?? null);
  const [readMessages, setReadMessages] = useState<Record<string, string>>({});
  const inboxPane = useRef<HTMLElement>(null);
  const threadPane = useRef<HTMLElement>(null);
  const previousId = useRef(activeId);
  const page = usePagination(organizerId);

  const operation = useOperation(
    () => getOrganizerConversations(organizerId, page.cursor),
    `${organizerId}:${page.cursor ?? ""}`,
  );

  const inboxHref = `${workspaceHref}/messages`;

  useEffect(() => {
    function restore() {
      setActiveId(
        organizerRecordSelection(
          "messages",
          window.location.pathname,
          window.location.search,
          workspaceHref,
        ),
      );
    }

    window.addEventListener("popstate", restore);

    return () => window.removeEventListener("popstate", restore);
  }, [workspaceHref]);

  useLayoutEffect(() => {
    const previous = previousId.current;

    if (previous === activeId) return;

    previousId.current = activeId;

    if (activeId !== null) {
      threadPane.current?.focus();

      return;
    }

    const row = Array.from(inboxPane.current?.querySelectorAll("a") ?? []).find(
      (link) => link.dataset.conversationId === previous,
    );

    (row ?? inboxPane.current)?.focus();
  }, [activeId]);

  function navigate(event: MouseEvent<HTMLAnchorElement>, id: string | null) {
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

    if (id === activeId) return;

    if (
      id === null &&
      window.history.state?.organizerMessagesFromInbox === inboxHref
    ) {
      window.history.back();

      return;
    }

    const href = id === null ? inboxHref : messageHref(workspaceHref, id);

    if (id === null) {
      window.history.replaceState(null, "", href);
    } else {
      window.history.pushState(
        activeId === null ? { organizerMessagesFromInbox: inboxHref } : null,
        "",
        href,
      );
    }

    setActiveId(id);
  }

  const noteRead = useCallback(({ id, lastMessage }: ChatConversation) => {
    // Keep the badge cleared for this snapshot only. A newer preview may be unread.
    if (!lastMessage) return;

    setReadMessages((previous) =>
      previous[id] === lastMessage.id
        ? previous
        : { ...previous, [id]: lastMessage.id },
    );
  }, []);

  function refreshInboxAfterReply() {
    page.reset();
    operation.reload();
  }

  return (
    <div className="organizer-messages">
      <div
        className="organizer-messages-layout"
        data-thread-open={activeId !== null}
      >
        <section
          className="organizer-messages-inbox"
          aria-label="Conversations"
          tabIndex={-1}
          ref={inboxPane}
        >
          <h2>Conversations</h2>
          <div className="organizer-messages-list">
            <OperationResult operation={operation}>
              {({ conversations, nextCursor }) => (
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
                              href={messageHref(workspaceHref, row.id)}
                              aria-current={
                                activeId === row.id ? "true" : undefined
                              }
                              data-conversation-id={row.id}
                              onClick={(event) => navigate(event, row.id)}
                            >
                              <span aria-hidden="true">
                                <Avatar
                                  initials={initialsFromName(row.customerName)}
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
                                      <span className="sr-only"> unread</span>
                                    </Badge>
                                  )}
                                  {row.sharedWithOrganizer &&
                                    row.aiHandoff?.pending && (
                                      <Badge tone="warning">
                                        Needs attention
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
              )}
            </OperationResult>
          </div>
        </section>
        <section
          className="organizer-messages-main"
          aria-label="Conversation"
          tabIndex={-1}
          ref={threadPane}
        >
          {activeId === null ? (
            <div className="organizer-messages-placeholder">
              <Icon name="message" size={26} />
              <h2>Select a conversation</h2>
              <p>Open a conversation to see the messages and reply.</p>
            </div>
          ) : (
            <>
              <a
                className="organizer-messages-back"
                href={inboxHref}
                onClick={(event) => navigate(event, null)}
              >
                <Icon name="arrow" size={16} />
                Back to conversations
              </a>
              <OrganizerThread
                key={activeId}
                id={activeId}
                organizerId={organizerId}
                workspaceHref={workspaceHref}
                canToggleAi={canToggleAi}
                onRead={noteRead}
                onReply={refreshInboxAfterReply}
              />
            </>
          )}
        </section>
      </div>
    </div>
  );
}

type OrganizerThreadProps = InquiryScope & {
  id: string;
  canToggleAi: boolean;
  onRead: (conversation: ChatConversation) => void;
  onReply: () => void;
};

function OrganizerThread(props: OrganizerThreadProps) {
  const { organizerId, id } = props;

  const operation = useOperation(
    () =>
      id
        ? getOrganizerThread(organizerId, id)
        : Promise.reject(new Error("This conversation is unavailable.")),
    `${organizerId}:${id}`,
  );

  return (
    <OperationResult operation={operation}>
      {(thread) => <OrganizerThreadContent {...props} initialThread={thread} />}
    </OperationResult>
  );
}

function OrganizerThreadContent({
  organizerId,
  workspaceHref,
  id,
  canToggleAi,
  onRead,
  onReply,
  initialThread,
}: OrganizerThreadProps & { initialThread: ChatThread }) {
  const [thread, setThread] = useState(initialThread);
  const { conversation, messages, nextCursor } = thread;
  const detailsId = useId();
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [savingAi, setSavingAi] = useState(false);
  const [aiError, setAiError] = useState("");
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderError, setOlderError] = useState("");
  const requestId = useRef<string | undefined>(undefined);
  const composer = useRef<HTMLTextAreaElement>(null);
  const historyPane = useRef<HTMLDivElement>(null);
  const earlierButton = useRef<HTMLButtonElement>(null);
  const earlierPosition = useRef<{
    top: number;
    height: number;
    restoreFocus: boolean;
  } | null>(null);

  useEffect(() => onRead(initialThread.conversation), [initialThread, onRead]);

  useLayoutEffect(() => {
    const pane = historyPane.current;

    if (!pane) return;

    const earlier = earlierPosition.current;

    if (earlier) {
      pane.scrollTop = earlier.top + pane.scrollHeight - earlier.height;

      if (earlier.restoreFocus)
        (earlierButton.current ?? pane).focus({ preventScroll: true });

      earlierPosition.current = null;
    } else {
      pane.scrollTop = pane.scrollHeight;
    }
  }, [messages]);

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
      onRead(older.conversation);
    } catch (cause) {
      setOlderError(errorMessage(cause));
    } finally {
      setLoadingOlder(false);
    }
  }

  async function toggleAi() {
    if (savingAi || sending) return;

    setSavingAi(true);
    setAiError("");

    try {
      const aiState = await updateOrganizerConversationAi(
        organizerId,
        id,
        !conversation.aiEnabled,
        conversation.aiVersion,
      );
      setThread((previous) => ({
        ...previous,
        conversation: { ...previous.conversation, ...aiState },
      }));
    } catch (cause) {
      setAiError(errorMessage(cause));

      if (cause instanceof ApiError && cause.status === 409) {
        try {
          const latest = await getOrganizerThread(organizerId, id);
          setThread((previous) => mergeThread(previous, latest));
          onRead(latest.conversation);
        } catch (refreshError) {
          setAiError(errorMessage(refreshError));
        }
      }
    } finally {
      setSavingAi(false);
    }
  }

  async function send(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!draft.trim() || sending || savingAi) return;

    const form = event.currentTarget;
    const idempotencyKey = requestId.current ?? crypto.randomUUID();
    requestId.current = idempotencyKey;
    setError("");
    setSending(true);

    try {
      const { message, ...aiState } = await replyToOrganizerThread(
        organizerId,
        id,
        draft.trim(),
        idempotencyKey,
      );
      setThread((previous) => {
        const next = addSentMessages(previous, [message]);

        return {
          ...next,
          conversation: {
            ...next.conversation,
            ...mergeAiStateByVersion(previous.conversation, aiState),
          },
        };
      });
      setDraft("");
      requestId.current = undefined;
      onReply();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setSending(false);

      if (
        document.activeElement === document.body ||
        form.contains(document.activeElement)
      ) {
        composer.current?.focus({ preventScroll: true });
      }
    }
  }

  const showAiSwitch = canToggleAi && conversation.sharedWithOrganizer;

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
              {conversation.sharedWithOrganizer && (
                <Badge tone="neutral">Shared by customer</Badge>
              )}
            </div>
          </div>
          {(showAiSwitch || conversation.bookingRequestId) && (
            <div className="organizer-message-actions">
              {showAiSwitch && (
                <MessageAiSwitch
                  enabled={conversation.aiEnabled}
                  saving={savingAi}
                  disabled={sending}
                  showAction
                  onToggle={() => void toggleAi()}
                />
              )}
              {conversation.bookingRequestId && (
                <>
                  <Button
                    variant="secondary"
                    size="small"
                    icon="info"
                    aria-expanded={detailsOpen}
                    aria-controls={detailsOpen ? detailsId : undefined}
                    onClick={() => setDetailsOpen((value) => !value)}
                  >
                    Event details
                  </Button>
                  <ActionLink
                    href={inquiryHref(
                      workspaceHref,
                      conversation.bookingRequestId,
                    )}
                  >
                    View inquiry
                  </ActionLink>
                </>
              )}
            </div>
          )}
        </header>
        {aiError && (
          <Toast tone="danger" placement="inline">
            {aiError}
          </Toast>
        )}

        <div
          ref={historyPane}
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
            role="log"
            aria-label="Conversation messages"
          >
            {!messages.length && <p>No messages in this conversation yet.</p>}
            {messages.map((message) => (
              <article
                key={message.id}
                data-organizer-reply={message.senderRole === "admin"}
              >
                <div className="organizer-message-meta">
                  <strong>
                    {message.senderRole === "customer"
                      ? conversation.customerName
                      : message.senderRole === "assistant"
                        ? "AI agent"
                        : "Organizer"}
                  </strong>
                  <time dateTime={message.createdAt}>
                    {formatEnPhDateTime(new Date(message.createdAt))}
                  </time>
                </div>
                {message.body && <p>{message.body}</p>}
                {conversation.sharedWithOrganizer ? (
                  <MessageImages message={message} />
                ) : (
                  !message.body &&
                  !!message.images?.length && <p>Image attachment</p>
                )}
              </article>
            ))}
          </div>
        </div>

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
          <Button
            type="submit"
            disabled={!draft.trim() || savingAi}
            pending={sending}
          >
            {sending ? "Sending…" : error ? "Retry reply" : "Send reply"}
          </Button>
        </form>
      </div>

      {detailsOpen && conversation.bookingRequestId && (
        <ConversationContext
          view="details"
          admin
          conversationId={id}
          bookingId={conversation.bookingRequestId}
          organizerId={organizerId}
          organizerName={conversation.organizerName}
          panelId={detailsId}
          onClose={() => setDetailsOpen(false)}
        />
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
  canToggleAi,
}: Scope &
  InquiryScope & {
    section: Section;
    inquiryId?: string;
    conversationId?: string;
    canToggleAi: boolean;
  }) {
  const scope = { organizerSlug, organizerId, workspaceHref };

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
      return (
        <OrganizerMessages
          key={organizerSlug}
          conversationId={conversationId}
          canToggleAi={canToggleAi}
          {...scope}
        />
      );
    case "quotations":
      return <Quotations key={organizerSlug} {...scope} />;
    case "calendar":
      return <Schedule key={organizerSlug} {...scope} />;
  }
}
