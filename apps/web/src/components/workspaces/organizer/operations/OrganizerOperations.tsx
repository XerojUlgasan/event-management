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
  Badge,
  Button,
  Dialog,
  Drawer,
  FormField,
  Icon,
  Input,
  Markdown,
  Panel,
  Pagination,
  Textarea,
  Tabs,
  Select,
  Toast,
} from "@event-management/ui";
import {
  MessageBack,
  MessageComposer,
  MessageHeader,
  MessageHistory,
  MessagesLayout,
} from "../../../messages/MessagesLayout";
import {
  clearInquiryWait,
  getOrganizerInquiry,
  getOrganizerConversationInbox,
  getOrganizerQuotation,
  getOrganizerQuotations,
  type OrganizerQuotation,
  getOrganizerSchedule,
  getOrganizerThread,
  replyToOrganizerThread,
} from "../../../../lib/data/booking-requests/organizer-operations";
import { ApiError } from "../../../../lib/http/request";
import {
  bookingDate,
  bookingEventDayStatusLabels,
} from "../../../booking-requests/BookingRequestDisplay";
import { MessageImages } from "../../../messages/MessageImages";
import { ConversationContext } from "../../../messages/ConversationContext";
import { observedInquiryCustomerMessageId } from "../../../../lib/services/messages/observed-inquiry-message";
import { SharedCatalogCard } from "../../../messages/SharedCatalogCard";
import { QuotationItems } from "../../../quotations/QuotationItems";
import type { QuotationDraftNavigation } from "../../../quotations/QuotationComposer";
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
import { formatEnPhDateTime } from "../../../../lib/utils/formatting/dates";
import { initialsFromName } from "../../../../lib/utils/formatting/name";
import { quotationExpirationMessage } from "../../../../lib/utils/quotations/expiration-message";
import "../../../../styles/messages/messages.css";
import "../../../../styles/workspaces/organizer/messages.css";
import "../../../../styles/workspaces/organizer/quotations.css";
import {
  organizerBookingHref,
  organizerConversationHref,
  organizerMessagesHref,
  organizerMessagesLocation,
  organizerPreparationHref,
  organizerWorkspaceHref,
} from "../../../../lib/navigation/salikha-routes";
import { formatPesosFromMinor } from "../../../../lib/utils/formatting/money";
import { usePagination } from "../../../../lib/pagination/use-pagination";
import { useRealtimeThread } from "../../../../lib/services/messages/use-realtime-thread";
import {
  InquiryRecord,
  ConversationRows,
  InquiryScopeFacts,
  InquiryStatus,
  InquirySummary,
} from "./OrganizerInquiryViews";

import { InquiryQuotations } from "./InquiryQuotations";
import { InquiryCatalogDialog } from "./InquiryCatalogDialog";
import InquiryConfirmationPanel from "./InquiryConfirmationPanel";
import InquiryWorkflowPanel from "./InquiryWorkflowPanel";
import { ScheduleAgenda } from "./ScheduleAgenda";
import "../../../../styles/workspaces/organizer/event-details.css";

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

function MessageOptions({
  label,
  active,
  children,
  icon = "more",
}: {
  label: string;
  active?: boolean;
  icon?: "more" | "filter";
  children: (close: () => void) => ReactNode;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;

    function dismiss(event: PointerEvent) {
      if (
        event.target instanceof Node &&
        !trigger.current?.parentElement?.contains(event.target)
      )
        setOpen(false);
    }

    document.addEventListener("pointerdown", dismiss);

    return () => document.removeEventListener("pointerdown", dismiss);
  }, [open]);

  function close() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }

  return (
    <div
      className="organizer-message-options"
      onBlur={(event) => {
        if (
          event.relatedTarget &&
          !event.currentTarget.contains(event.relatedTarget)
        )
          setOpen(false);
      }}
      onKeyDown={(event) => {
        if (open && event.key === "Escape") {
          event.stopPropagation();
          close();
        }
      }}
    >
      <Button
        ref={trigger}
        variant="plain"
        icon={icon}
        aria-label={label}
        title={label}
        aria-expanded={open}
        aria-controls={id}
        data-active={active}
        onClick={() => setOpen(!open)}
      />
      <div id={id} className="organizer-options-panel" hidden={!open}>
        {children(close)}
      </div>
    </div>
  );
}

type InquiryDetailsTab = "overview" | "planning" | "booking";

function InquiryDetails({
  organizerId,
  organizerSlug,
  inquiry,
  canQuote,
  initialTab = "overview",
  initialEventDayId,
  onClose,
  onChange,
}: {
  organizerId: string;
  organizerSlug: string;
  inquiry: InquiryDetail;
  canQuote?: boolean;
  initialTab?: InquiryDetailsTab;
  initialEventDayId?: string;
  onClose: () => void;
  onChange: () => void;
}) {
  const tabId = useId();
  const panels = [
    { value: "overview", label: "Overview" },
    { value: "planning", label: "Planning" },
    ...(canQuote
      ? [
          { value: "quotes", label: "Quotes" },
          { value: "booking", label: "Booking" },
        ]
      : []),
  ];
  const [tab, setTab] = useState<string>(initialTab);
  const [visited, setVisited] = useState(new Set([tab]));
  const [tabRequest, setTabRequest] = useState<{ tab: string }>();
  const [planningRequest, setPlanningRequest] = useState(0);
  const [confirmationVersion, setConfirmationVersion] = useState(0);
  const [workflowVersion, setWorkflowVersion] = useState(0);
  const [planningRevision, setPlanningRevision] = useState(0);
  const quotationDraft = useRef<QuotationDraftNavigation>(null);
  const { bookingRequest, attention } = inquiry;
  const [selectedDayId, setSelectedDayId] = useState(
    initialEventDayId ?? bookingRequest.eventDays[0]?.id,
  );

  const leaveQuotation = useCallback((proceed: () => void) => {
    if (quotationDraft.current) quotationDraft.current.requestLeave(proceed);
    else proceed();
  }, []);

  const selectDay = useCallback(
    (dayId: string) => {
      if (dayId !== selectedDayId)
        leaveQuotation(() => setSelectedDayId(dayId));
    },
    [selectedDayId, leaveQuotation],
  );

  useEffect(() => {
    if (!bookingRequest.eventDays.some(({ id }) => id === selectedDayId))
      setSelectedDayId(bookingRequest.eventDays[0]?.id);
  }, [bookingRequest.eventDays, selectedDayId]);
  const inquiryId = bookingRequest.id;

  const activeTab = panels.some(({ value }) => value === tab)
    ? tab
    : "overview";

  const canOpenPreparation =
    canQuote &&
    bookingRequest.status !== "cancelled" &&
    bookingRequest.status !== "declined";

  useLayoutEffect(() => {
    if (tabRequest)
      document
        .getElementById(`${tabId}-${tabRequest.tab}`)
        ?.focus({ preventScroll: true });
  }, [tabId, tabRequest]);

  function openTab(value: string) {
    setTab(value);
    setVisited((previous) =>
      previous.has(value) ? previous : new Set([...previous, value]),
    );
  }

  function openLinkedTab(value: string) {
    setTabRequest({ tab: value });
    openTab(value);
  }

  function openPlanning(dayId?: string) {
    const open = () => {
      if (dayId) setSelectedDayId(dayId);

      setPlanningRequest((request) => request + 1);
      openLinkedTab("planning");
    };

    if (dayId && dayId !== selectedDayId) leaveQuotation(open);
    else open();
  }

  function refreshConfirmation() {
    setConfirmationVersion((version) => version + 1);
    onChange();
  }

  return (
    <InquiryWorkflowPanel
      organizerId={organizerId}
      inquiryId={inquiryId}
      eventType={bookingRequest.eventType?.trim() || "Event inquiry"}
      selectedDayId={selectedDayId}
      onSelectDay={selectDay}
      planningActive={activeTab === "planning"}
      planningRequest={planningRequest}
      refreshVersion={`${workflowVersion}:${inquiryTerminalState(bookingRequest)}`}
      onChange={() => {
        setPlanningRevision((version) => version + 1);
        refreshConfirmation();
      }}
      record={
        <InquiryRecord
          inquiry={bookingRequest}
          catalogPreview={inquiry.catalogPreview}
        />
      }
    >
      {({ overview, planning, planningAvailable, saving }) => (
        <Dialog
          title={
            <>
              <span>Event details</span>
              <InquiryStatus inquiry={bookingRequest} attention={attention} />
            </>
          }
          onClose={() => {
            if (!saving) leaveQuotation(onClose);
          }}
          className="inquiry-drawer organizer-event-details"
        >
          <p className="event-drawer-context">
            {[
              bookingRequest.eventType?.trim(),
              bookingRequest.inquiryDetails.contact.name?.trim(),
            ]
              .filter(Boolean)
              .join(" · ") || "Customer name unavailable"}
          </p>
          <Tabs
            role="tablist"
            aria-label="Event details"
            className="event-drawer-tabs"
            items={panels.map((item) => ({
              ...item,
              id: `${tabId}-${item.value}`,
              panelId: `${tabId}-panel-${item.value}`,
            }))}
            active={activeTab}
            onChange={openTab}
          />
          {activeTab === "booking" && selectedDayId && (
            <FormField label="Event day" className="event-drawer-day">
              {(field) => (
                <Select
                  {...field}
                  value={selectedDayId}
                  disabled={saving}
                  onChange={(event) => selectDay(event.target.value)}
                >
                  {bookingRequest.eventDays.map(
                    ({ id, date, status }, index) => (
                      <option key={id} value={id}>
                        Day {index + 1} · {bookingDate(date)} ·{" "}
                        {bookingEventDayStatusLabels[status]}
                      </option>
                    ),
                  )}
                </Select>
              )}
            </FormField>
          )}
          {panels.map(({ value }) => (
            <div
              key={value}
              role="tabpanel"
              tabIndex={0}
              hidden={activeTab !== value}
              className="event-drawer-panel"
              id={`${tabId}-panel-${value}`}
              aria-labelledby={`${tabId}-${value}`}
            >
              {value === "overview" && (
                <div className="event-overview-grid">
                  <InquirySummary inquiry={bookingRequest} />
                  {overview}
                </div>
              )}
              {value === "planning" && visited.has(value) && planning}
              {value === "quotes" && canQuote && visited.has(value) && (
                <div className="booking-quote-workspace">
                  {selectedDayId && (
                    <InquiryQuotations
                      key={inquiryId}
                      eventDayId={selectedDayId}
                      inquiry={bookingRequest}
                      catalogPreview={inquiry.catalogPreview}
                      organizer={{ id: organizerId, slug: organizerSlug }}
                      planningRevision={planningRevision}
                      planningAvailable={planningAvailable}
                      onChange={() => {
                        setWorkflowVersion((version) => version + 1);
                        refreshConfirmation();
                      }}
                      readOnly={!!inquiryTerminalState(bookingRequest)}
                      onOpenPlanning={openPlanning}
                      onOpenBooking={() => openLinkedTab("booking")}
                      draftNavigationRef={quotationDraft}
                    />
                  )}
                </div>
              )}
              {value === "booking" && selectedDayId && visited.has(value) && (
                <InquiryConfirmationPanel
                  key={inquiryId}
                  organizerId={organizerId}
                  inquiryId={inquiryId}
                  eventDayId={selectedDayId}
                  cancelled={bookingRequest.eventDays.some(
                    ({ id, status }) =>
                      id === selectedDayId && status === "cancelled",
                  )}
                  onOpenPlanning={openPlanning}
                  preparationHref={
                    canOpenPreparation &&
                    (bookingRequest.status === "accepted" ||
                      bookingRequest.eventDays.some(
                        ({ status }) => status === "scheduled",
                      ))
                      ? organizerPreparationHref(
                          organizerWorkspaceHref(organizerId),
                          inquiryId,
                          bookingRequest.eventDays.some(
                            ({ id, status }) =>
                              id === selectedDayId && status === "scheduled",
                          )
                            ? selectedDayId
                            : undefined,
                        )
                      : undefined
                  }
                  onChange={(bookingConfirmed) => {
                    setWorkflowVersion((version) => version + 1);

                    if (!bookingConfirmed)
                      setPlanningRevision((version) => version + 1);

                    onChange();
                  }}
                  refreshVersion={confirmationVersion}
                  onOpenQuotes={() => openLinkedTab("quotes")}
                />
              )}
            </div>
          ))}
        </Dialog>
      )}
    </InquiryWorkflowPanel>
  );
}

function OrganizerMessages({
  organizerId,
  organizerSlug,
  workspaceHref,
  conversationId,
  inquiryId,
  canQuote,
}: Scope &
  InquiryScope & {
    conversationId?: string;
    inquiryId?: string;
    canQuote?: boolean;
  }) {
  const [selection, setSelection] = useState(() =>
    inboxSelection(inquiryId, conversationId),
  );

  const [filter, setFilter] = useState<InquiryFilter>("all_open");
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
  const page = usePagination(JSON.stringify([organizerId, filter]));

  const refreshInbox = useCallback(() => setRefresh((value) => value + 1), []);

  const operation = useOperation(
    () => getOrganizerConversationInbox(organizerId, filter, page.cursor),
    JSON.stringify([organizerId, filter, page.cursor]),
    true,
    refresh,
  );

  useEffect(() => {
    function restore() {
      const location = organizerMessagesLocation(window.location.search);
      setSelection(inboxSelection(location.inquiryId, location.conversationId));
    }

    window.addEventListener("popstate", restore);
    window.addEventListener("focus", refreshInbox);

    const poll = setInterval(() => {
      if (document.visibilityState === "visible") refreshInbox();
    }, 5000);

    return () => {
      clearInterval(poll);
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
      (link) =>
        link.dataset.inboxSelection === previous ||
        link.dataset.inboxInquiry === previous,
    );

    (row ?? inboxPane.current)?.focus({ preventScroll: true });
  }, [activeKey]);

  function navigate(
    event: MouseEvent<HTMLAnchorElement>,
    next: InboxSelection,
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
      (next.kind === "inquiry" && next.id === activeInquiryId) ||
      (next.kind === "conversation" && next.id === activeConversationId)
    )
      return;

    window.history.pushState(null, "", event.currentTarget.href);
    setSelection(next);
  }

  function filterButton(
    item: { value: InquiryFilter; label: string },
    close?: () => void,
  ) {
    return (
      <Button
        key={item.value}
        variant="plain"
        value={item.value}
        aria-pressed={filter === item.value}
        onClick={() => {
          setFilter(item.value);
          close?.();
        }}
      >
        <Icon
          name="check"
          size={15}
          className={
            filter === item.value ? "" : "organizer-filter-check-hidden"
          }
        />
        {item.label}
        {operation.data && <span>{operation.data.counts[item.value]}</span>}
      </Button>
    );
  }

  function openInbox() {
    window.history.pushState(null, "", organizerMessagesHref(workspaceHref));
    setSelection(null);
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
      <MessagesLayout
        modern
        className="organizer-messages-layout"
        inboxClassName="organizer-messages-inbox"
        threadClassName="organizer-messages-main"
        threadOpen={selection !== null}
        inboxRef={inboxPane}
        threadRef={threadPane}
        inboxTabIndex={-1}
        inboxHeader={
          <header className="organizer-inbox-header">
            <h2>Conversations</h2>
            <MessageOptions
              label="Filter conversations"
              icon="filter"
              active={filter !== "all_open"}
            >
              {(close) =>
                inquiryFilters.map((item) => filterButton(item, close))
              }
            </MessageOptions>
          </header>
        }
        inbox={
          <div className="organizer-messages-list">
            <OperationResult operation={operation}>
              {({ items, nextCursor }) => (
                <>
                  {items.length ? (
                    <ConversationRows
                      rows={items}
                      readMessages={readMessages}
                      activeInquiryId={activeInquiryId}
                      activeConversationId={activeConversationId}
                      workspaceHref={workspaceHref}
                      onOpen={navigate}
                    />
                  ) : (
                    <div className="organizer-messages-empty">
                      <h3>
                        {filter === "all_open"
                          ? "No open conversations"
                          : "No conversations match this filter"}
                      </h3>
                      {filter !== "all_open" && (
                        <Button
                          variant="plain"
                          size="small"
                          onClick={() => setFilter("all_open")}
                        >
                          Show all open
                        </Button>
                      )}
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
        }
      >
        {selection === null ? (
          <div className="organizer-messages-placeholder">
            <Icon name="message" size={26} />
            <h2>Select a conversation</h2>
          </div>
        ) : (
          <OrganizerThread
            key={activeKey}
            selection={selection}
            openInbox={openInbox}
            organizerId={organizerId}
            organizerSlug={organizerSlug}
            canQuote={canQuote}
            onRead={noteRead}
            onReply={refreshInbox}
            refresh={refresh}
          />
        )}
      </MessagesLayout>
    </div>
  );
}

type OrganizerThreadProps = {
  openInbox: () => void;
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

  const [recordOpen, setRecordOpen] = useState<InquiryDetailsTab | undefined>(
    () => {
      if (selection.kind !== "inquiry" || typeof window === "undefined") return;

      const params = new URLSearchParams(window.location.search);

      const panel = params.get("panel");

      if (
        params.get("inquiry") === selection.id &&
        (panel === "booking" || panel === "planning")
      )
        return panel;
    },
  );

  const [recordDay] = useState(() => {
    if (!recordOpen || typeof window === "undefined") return;

    return (
      new URLSearchParams(window.location.search).get("eventDayId") ?? undefined
    );
  });

  // Consume the return link once so a later visit opens Messages normally.
  useEffect(() => {
    if (recordOpen !== "booking" && recordOpen !== "planning") return;

    const url = new URL(window.location.href);
    url.searchParams.delete("panel");
    url.searchParams.delete("eventDayId");
    window.history.replaceState(window.history.state, "", url);
  }, [recordOpen]);

  return (
    <>
      {!operation.data && <MessageBack onClick={props.openInbox} />}
      <OperationResult operation={operation}>
        {({ thread, inquiry }) =>
          thread ? (
            <OrganizerThreadContent
              key={thread.conversation.id}
              {...props}
              inquiry={inquiry}
              initialThread={thread}
              initialDetailsTab={recordOpen}
              initialEventDayId={recordDay}
            />
          ) : inquiry ? (
            <div className="organizer-messages-placeholder">
              <MessageBack onClick={props.openInbox} />
              <Icon name="clipboard" size={26} />
              <h2>{inquiry.bookingRequest.eventType || "Event inquiry"}</h2>
              <p>No conversation is linked to this inquiry.</p>
              <Button
                variant="secondary"
                aria-haspopup="dialog"
                onClick={() => setRecordOpen("overview")}
              >
                Event details
              </Button>
              {recordOpen && (
                <InquiryDetails
                  {...props}
                  inquiry={inquiry}
                  initialTab={recordOpen}
                  initialEventDayId={recordDay}
                  onChange={props.onReply}
                  onClose={() => setRecordOpen(undefined)}
                />
              )}
            </div>
          ) : null
        }
      </OperationResult>
    </>
  );
}

function OrganizerThreadContent({
  openInbox,
  organizerId,
  organizerSlug,
  canQuote,
  onRead,
  onReply,
  inquiry,
  initialThread,
  initialDetailsTab,
  initialEventDayId,
}: OrganizerThreadProps & {
  inquiry?: InquiryDetail;
  initialThread: ChatThread;
  initialDetailsTab?: InquiryDetailsTab;
  initialEventDayId?: string;
}) {
  const id = initialThread.conversation.id;
  const attention = inquiry?.attention;
  const inquiryId = inquiry?.bookingRequest.id;
  const closed = attention?.closed;
  const canWorkInquiry =
    !!inquiry && !closed && !inquiryTerminalState(inquiry.bookingRequest);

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
  const customerName =
    inquiry?.bookingRequest.inquiryDetails.contact.name?.trim() ||
    conversation.customerName;
  const detailsId = useId();
  const [details, setDetails] = useState<InquiryDetailsTab | undefined>(
    inquiry ? initialDetailsTab : undefined,
  );
  const [selectedQuotation, setSelectedQuotation] = useState<{
    quotationId: string;
  } | null>(null);
  const [draft, setDraft] = useState("");
  const [waitForReply, setWaitForReply] = useState(false);
  const [catalog, setCatalog] = useState(false);
  const [attached, setAttached] = useState<InquiryCatalogItem>();
  const [sending, setSending] = useState(false);
  const [clearingWait, setClearingWait] = useState(false);
  const [waitError, setWaitError] = useState("");
  const [error, setError] = useState("");
  const sendLabel = sending ? "Sending…" : error ? "Retry reply" : "Send reply";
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
        <MessageHeader
          back={<MessageBack onClick={openInbox} />}
          initials={initialsFromName(customerName)}
          name={customerName}
          detail={
            conversation.organizerId &&
            !conversation.bookingRequestId &&
            !conversation.isOrganizerAssistant
              ? "Storefront chat"
              : (conversation.eventType ?? "General conversation")
          }
        >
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
                    !inquiry && current ? undefined : "overview",
                  )
                }
              >
                Event details
              </Button>
            </div>
          )}
        </MessageHeader>
        {inquiry && (
          <div className="organizer-inquiry-context">
            <div className="organizer-inquiry-facts">
              <InquiryStatus
                inquiry={inquiry.bookingRequest}
                attention={attention}
              />
              <InquiryScopeFacts inquiry={inquiry.bookingRequest} compact />
            </div>
            {canWorkInquiry && (
              <Button
                variant="plain"
                size="small"
                aria-haspopup="dialog"
                onClick={() => setDetails("planning")}
              >
                <Icon name="calendar" size={15} />
                Planning
              </Button>
            )}
          </div>
        )}

        <MessageHistory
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
                      ? conversation.organizerId &&
                        !conversation.bookingRequestId &&
                        !conversation.isOrganizerAssistant
                        ? message.senderName
                        : conversation.customerName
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
                      onClick={() =>
                        setSelectedQuotation({
                          quotationId: message.quotationId!,
                        })
                      }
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
        </MessageHistory>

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

        <MessageComposer
          className="organizer-message-compose"
          onSubmit={(event) => void send(event)}
        >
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
          <div className="organizer-reply-row">
            {canWorkInquiry && (
              <MessageOptions
                label={
                  waitForReply
                    ? "Reply options, waiting enabled"
                    : "Reply options"
                }
                active={waitForReply}
              >
                {(close) => (
                  <>
                    <Button
                      variant="plain"
                      icon="plus"
                      disabled={sending}
                      onClick={() => {
                        close();
                        setCatalog(true);
                      }}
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
                          close();
                          draftChanged();
                        }}
                      />
                      Wait for customer reply
                    </label>
                  </>
                )}
              </MessageOptions>
            )}
            <Textarea
              variant="plain"
              ref={composer}
              name="reply"
              aria-label="Reply"
              autoComplete="off"
              placeholder="Write a reply…"
              value={draft}
              rows={1}
              maxLength={MAX_MESSAGE_BODY_LENGTH}
              readOnly={sending}
              onChange={(event) => {
                setDraft(event.target.value);
                draftChanged();
              }}
            />
            <Button
              type="submit"
              size="icon"
              icon="arrow"
              aria-label={sendLabel}
              title={sendLabel}
              disabled={
                (!draft.trim() && !(canWorkInquiry && attached)) || clearingWait
              }
              pending={sending}
            />
          </div>
        </MessageComposer>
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
          initialTab={details}
          initialEventDayId={initialEventDayId}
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
      {canQuote && conversation.bookingRequestId && selectedQuotation && (
        <Dialog title="Quotation" onClose={() => setSelectedQuotation(null)}>
          <BookingQuotations
            bookingId={conversation.bookingRequestId}
            quotationId={selectedQuotation.quotationId}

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
    case "expired":
      return <Badge tone="warning">Expired</Badge>;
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
          {(quote) => {
            return (
              <>
                <div className="organizer-quote-context">
                  <h3>{quote.eventType || "Event inquiry"}</h3>
                  <p>{quote.contactName || "Customer name unavailable"}</p>
                  <p>
                    {quote.days.length === 1
                      ? "1 event day"
                      : `${quote.days.length} event days`}
                  </p>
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
                    {quote.expiredAt && (
                      <span>
                        Expired{" "}
                        <time dateTime={quote.expiredAt}>
                          {quotationDateTime.format(new Date(quote.expiredAt))}
                        </time>{" "}
                        (PHT)
                      </span>
                    )}
                    {quote.expirationReason && (
                      <p>
                        {quotationExpirationMessage(quote.expirationReason)}
                      </p>
                    )}
                  </div>
                </div>
                {quote.days.map((day, index) => (
                  <details key={day.id} open={quote.days.length === 1}>
                    <summary>
                      Day {index + 1} · {bookingDate(day.eventDate)} ·{" "}
                      {formatPesosFromMinor(day.totalAmountMinor)}
                    </summary>
                    <QuotationItems items={day.items} />
                    {day.revisionReason && (
                      <p>Revision · {day.revisionReason}</p>
                    )}
                  </details>
                ))}
                <dl className="organizer-quote-amounts">
                  <div>
                    <dt>Quote total</dt>
                    <dd>
                      <strong>{formatPesosFromMinor(quote.amountMinor)}</strong>
                    </dd>
                  </div>
                </dl>
                {(quote.previousVersion !== null || quote.supersededAt) && (
                  <section className="organizer-quote-context">
                    <h3>Revision history</h3>
                    {quote.previousVersion !== null && (
                      <p>Revision of version {quote.previousVersion}</p>
                    )}
                    {quote.supersededAt && (
                      <p>
                        Superseded{" "}
                        <time dateTime={quote.supersededAt}>
                          {quotationDateTime.format(
                            new Date(quote.supersededAt),
                          )}
                        </time>{" "}
                        (PHT)
                      </p>
                    )}
                  </section>
                )}
                <div className="organizer-quote-actions">
                  <ActionLink
                    href={organizerBookingHref(
                      workspaceHref,
                      quote.inquiryId,
                      "planning",
                      quote.eventDayId,
                    )}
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
            );
          }}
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
                          <span>
                            Version {quote.version} ·{" "}
                            {bookingDate(quote.eventDate)}
                          </span>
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
                        {quote.expiredAt && (
                          <span>
                            Expired{" "}
                            <time dateTime={quote.expiredAt}>
                              {quotationDate.format(new Date(quote.expiredAt))}
                            </time>
                          </span>
                        )}
                        {quote.expirationReason && (
                          <span>
                            {quotationExpirationMessage(quote.expirationReason)}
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
                            "planning",
                            quote.eventDayId,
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
  const today = calendarDateInTimeZone(new Date(), "Asia/Manila");

  const [month, setMonth] = useState(() => today.slice(0, 7));

  const operation = useOperation(
    () => getOrganizerSchedule(organizerSlug, month),
    `${organizerSlug}:${month}`,
  );

  return (
    <ScheduleAgenda
      month={month}
      today={today}
      workspaceHref={workspaceHref}
      eventDays={operation.data?.eventDays}
      error={operation.error}
      retry={operation.reload}
      onMonthChange={(value) => {
        if (value === month) return;

        setMonth(value);
        // A rapid return to the previous month still needs a fresh result.
        operation.reload();
      }}
    />
  );
}

function OrganizerSchedule(scope: Scope) {
  const [ready, setReady] = useState(false);

  // Wait for the browser clock so hydration cannot retain a stale Today marker.
  useEffect(() => setReady(true), []);

  return ready ? (
    <Schedule {...scope} />
  ) : (
    <Panel>
      <p className="ui-month-calendar-status" role="status">
        Loading calendar…
      </p>
    </Panel>
  );
}

export function OrganizerOperations({
  section,
  organizerSlug,
  organizerId,
  workspaceHref,
  inquiryId,
  conversationId,
  canQuote,
}: Scope &
  InquiryScope & {
    section: Section;
    inquiryId?: string;
    conversationId?: string;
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
          canQuote={canQuote}
          {...scope}
        />
      );
    case "quotations":
      return <Quotations key={organizerSlug} {...scope} />;
    case "calendar":
      return <OrganizerSchedule key={organizerSlug} {...scope} />;
  }
}
