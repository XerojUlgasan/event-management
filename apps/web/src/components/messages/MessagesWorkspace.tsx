import { MessageAiSwitch } from "./MessageAiSwitch";
import {
  reviewForComposition,
  reviewForSend,
} from "../../lib/services/messages/booking-review";
import { latestSuggestedReplyMessage } from "../../lib/services/messages/suggested-replies";
import { navigateWorkspace } from "../../lib/navigation/workspace-navigation";
import { MAX_MESSAGE_BODY_LENGTH } from "@event-management/contracts/limits/messages";
import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  AssistantTyping,
  Avatar,
  Badge,
  Button,
  Dialog,
  Icon,
  InfoDisclosure,
  Markdown,
  Textarea,
  useNotifications,
} from "@event-management/ui";

import type {
  ChatConversation,
  ChatMessage,
} from "../../lib/data/messages/conversations";
import { bookingDate } from "../booking-requests/BookingRequestDisplay";
import { ConversationBooking } from "../booking-requests/ConversationBooking";
import { Quotations } from "../quotations/Quotations";
import {
  ConversationContext,
  type ConversationContextView,
} from "./ConversationContext";
import "../../styles/messages/messages.css";
import { MessageAttachments, MessageImages } from "./MessageImages";
import { CatalogRecommendations } from "./CatalogRecommendations";
import { CatalogBrowseActions } from "./CatalogBrowseActions";
import { SuggestedReplies } from "./SuggestedReplies";
import { MessageProcessing } from "./MessageProcessing";
import { useAgentProfile } from "./use-agent-profile";
import { initialsFromName } from "../../lib/utils/formatting/name";
import { useRequestGeneration } from "../../lib/pagination/use-request-generation";
import {
  enPhDayFormatter,
  enPhTimeFormatter,
} from "../../lib/utils/formatting/dates";

function dayKey(value: string) {
  return new Date(value).toDateString();
}

function dayLabel(value: string) {
  const date = new Date(value);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);

  if (dayKey(value) === dayKey(today.toISOString())) return "Today";

  if (dayKey(value) === dayKey(yesterday.toISOString())) return "Yesterday";

  return enPhDayFormatter.format(date);
}

function preview(conversation: ChatConversation) {
  const message = conversation.lastMessage;

  if (!message) return "No messages yet";

  return (
    message.body ||
    (message.images?.length || message.pendingFiles?.length ? "Image" : "")
  );
}

const handoffReason = {
  customer_requested: "Customer requested a person",
  needs_admin_review: "Requires an admin decision",
  cannot_answer: "AI could not answer with available information",
} as const;

export function MessagesWorkspace({
  viewerRole,
  conversations,
  activeConversation,
  conversationFeed,
  activeId,
  onSelect,
  messages,
  loading,
  error,
  onRetry,
  onSend,
  onTalkToStaff,
  failedMessageIds = [],
  failedMessageErrors = {},
  onRetryMessage,
  onRetryProcessing,
  onToggleAi,
  pendingAiToggle = false,
  onBack,
  conversationOpen,
  listEmpty,
  threadEmpty,
  onNewChat,
  newChatBusy = false,
  sendDisabled = false,
  hasOlder = false,
  loadingOlder = false,
  olderError = "",
  onLoadOlder,
  historyNotice = "",
  localAiReplyPending = false,
  localImageFiles,
  requestedQuotationId,
  onBookingSubmitted,
  onBookingClosed,
  organizerWorkspace,
}: {
  requestedQuotationId?: string | null;
  organizerWorkspace?: { id: string; name: string };
  onBookingSubmitted?: () => void;
  onBookingClosed?: () => void;
  viewerRole: "admin" | "customer";
  conversations: ChatConversation[];
  activeConversation?: ChatConversation | null;
  conversationFeed?: {
    hasMore: boolean;
    pending: boolean;
    error: string;
    onLoadMore: () => void;
  };
  activeId: string | null;
  onSelect: (id: string) => void;
  messages: ChatMessage[];
  loading: boolean;
  error: string | null;
  onRetry?: () => void;
  onTalkToStaff?: (conversationId: string) => Promise<void>;
  onSend: (
    body: string,
    files: File[],
    requestId: string,
    reviewMessageId?: string,
  ) => Promise<void>;
  failedMessageIds?: string[];
  failedMessageErrors?: Record<string, string>;
  onRetryMessage?: (id: string) => void;
  onRetryProcessing?: (id: string) => Promise<void>;
  onToggleAi?: (
    conversationId: string,
    aiEnabled: boolean,
    expectedAiVersion: number,
  ) => void;
  pendingAiToggle?: boolean;
  onBack: () => void;
  conversationOpen: boolean;
  listEmpty: { title: string; body: string };
  threadEmpty: { title: string; body: string };
  onNewChat?: () => void;
  newChatBusy?: boolean;
  sendDisabled?: boolean;
  hasOlder?: boolean;
  loadingOlder?: boolean;
  olderError?: string;
  onLoadOlder?: () => void;
  historyNotice?: string;
  localAiReplyPending?: boolean;
  localImageFiles?: ReadonlyMap<string, File[]>;
}) {
  const { notify, notifyError } = useNotifications();
  const composerShortcutId = useId();
  const sharingNoticeId = useId();
  const detailsPanelId = useId();
  const [quotationId, setQuotationId] = useState<string | null>(null);
  const visibleQuotationId = requestedQuotationId ?? quotationId;
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const draft = activeId ? (drafts[activeId] ?? "") : "";
  const reviewPins = useRef<Record<string, string | null | undefined>>({});
  const respondedToSuggestion = useRef<Record<string, string>>({});

  const setDraft = (value: string) => {
    if (!activeId) return;

    if (viewerRole === "customer")
      reviewPins.current[activeId] = reviewForComposition(
        draft,
        value,
        reviewPins.current[activeId],
        messages,
      );

    setSendError("");
    setDrafts((previous) => ({ ...previous, [activeId]: value }));
  };

  const [fileDrafts, setFileDrafts] = useState<Record<string, File[]>>({});
  const files = activeId ? (fileDrafts[activeId] ?? []) : [];
  const sendKeys = useRef<
    Record<string, { body: string; files: File[]; requestId: string }>
  >({});
  const [pendingSends, setPendingSends] = useState<Record<string, boolean>>({});
  const sending = !!activeId && !!pendingSends[activeId];
  const pendingSendIds = useRef(new Set<string>());
  const [sendError, setSendError] = useState("");
  const [context, setContext] = useState<{
    conversationId: string;
    view: ConversationContextView;
  } | null>(null);
  const [shareConversationId, setShareConversationId] = useState<string | null>(
    null,
  );
  const [sharingConversation, setSharingConversation] = useState(false);
  const generation = useRequestGeneration();
  const thread = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const inbox = useRef<HTMLElement>(null);
  const inboxBoundary = useRef<HTMLDivElement>(null);
  const historyBoundary = useRef<HTMLDivElement>(null);
  const nearBottom = useRef(true);

  const active =
    (activeConversation?.id === activeId ? activeConversation : null) ??
    conversations.find((item) => item.id === activeId) ??
    null;

  const organizerChat =
    active?.isOrganizerAssistant || active?.sharedWithOrganizer;
  const showSharingNotice =
    viewerRole === "customer" && active?.isOrganizerAssistant;
  const hasHeaderControls =
    active?.bookingRequestId || onToggleAi || active?.aiHandoff;
  const agentProfile = useAgentProfile(!organizerChat);
  const assistantLabel = organizerChat
    ? "AI assistant"
    : agentProfile.senderLabel;

  const aiReplyPending =
    !!activeId &&
    !!active?.aiEnabled &&
    (localAiReplyPending || !!active.aiReplyPending);
  const isTeam = viewerRole === "customer";
  const detailsOpen =
    context?.conversationId === active?.id && context?.view === "details";
  const composerDisabled = !activeId || (!isTeam && sending) || sendDisabled;
  const suggestedMessage =
    isTeam &&
    active &&
    (!active.sharedWithOrganizer || active.aiEnabled) &&
    !composerDisabled &&
    !aiReplyPending
      ? latestSuggestedReplyMessage(messages)
      : undefined;
  const activeName = isTeam
    ? (active?.organizerName ?? "Organizer")
    : (active?.customerName ?? "Messages");
  const activeDetail = isTeam
    ? active?.sharedWithOrganizer
      ? "Shared with organizer staff"
      : active?.eventType || "Events and catering support"
    : [active?.eventType, active?.customerEmail].filter(Boolean).join(" · ") ||
      (active
        ? active.customerId
          ? "General inquiry"
          : "Anonymous inquiry"
        : "Choose a conversation to reply");
  const avatar = initialsFromName(activeName);
  const [bookingConversationId, setBookingConversationId] = useState<
    string | null
  >(null);

  const confirmOrganizerHandoff = async () => {
    if (!onTalkToStaff || !shareConversationId || sharingConversation) return;

    setSharingConversation(true);

    try {
      await onTalkToStaff(shareConversationId);
      setShareConversationId(null);
      notify("Conversation shared with organizer staff.");
    } catch (cause) {
      notifyError(
        cause,
        "Unable to share this conversation. Please try again.",
      );
    } finally {
      setSharingConversation(false);
    }
  };

  useEffect(() => {
    setSendError("");
    setContext(null);
    setQuotationId(null);
    generation.bump();

    return () => {
      generation.bump();
    };
  }, [activeId, generation]);

  const olderScroll = useRef<{
    id?: string;
    offset: number;
    height: number;
    top: number;
  } | null>(null);
  const previousFirst = useRef<string | undefined>(undefined);
  const previousActive = useRef<string | null>(null);
  useLayoutEffect(() => {
    const element = thread.current;
    const changedConversation = previousActive.current !== activeId;

    if (changedConversation) olderScroll.current = null;

    const first = messages[0]?.id;

    if (element && olderScroll.current && first !== previousFirst.current) {
      const anchor = olderScroll.current;

      const row = [
        ...element.querySelectorAll<HTMLElement>("[data-message-id]"),
      ].find((item) => item.dataset.messageId === anchor.id);

      element.scrollTop = row
        ? element.scrollTop +
          row.getBoundingClientRect().top -
          element.getBoundingClientRect().top -
          anchor.offset
        : anchor.top + element.scrollHeight - anchor.height;
      olderScroll.current = null;
    } else if (
      element &&
      (changedConversation ||
        !previousFirst.current ||
        nearBottom.current ||
        first !== previousFirst.current)
    ) {
      element.scrollTop = element.scrollHeight;
    }

    if (element)
      nearBottom.current =
        element.scrollHeight - element.scrollTop - element.clientHeight < 80;

    previousFirst.current = first;
    previousActive.current = activeId;
  }, [messages, activeId, aiReplyPending]);

  useEffect(() => {
    if (!loadingOlder) olderScroll.current = null;
  }, [loadingOlder]);

  const requestOlder = useCallback(() => {
    if (!onLoadOlder || loadingOlder || !hasOlder) return;

    const element = thread.current;

    if (element) {
      const top = element.getBoundingClientRect().top;

      const row = [
        ...element.querySelectorAll<HTMLElement>("[data-message-id]"),
      ].find((item) => item.getBoundingClientRect().bottom > top);

      olderScroll.current = {
        id: row?.dataset.messageId,
        offset: row ? row.getBoundingClientRect().top - top : 0,
        height: element.scrollHeight,
        top: element.scrollTop,
      };
    }

    onLoadOlder();
  }, [onLoadOlder, loadingOlder, hasOlder]);

  useEffect(() => {
    const root = inbox.current;
    const boundary = inboxBoundary.current;

    if (
      !root ||
      !boundary ||
      !conversationFeed?.hasMore ||
      conversationFeed.pending ||
      conversationFeed.error ||
      loading
    )
      return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && root.clientHeight > 0)
          conversationFeed.onLoadMore();
      },
      { root, rootMargin: "120px 0px" },
    );

    observer.observe(boundary);

    return () => observer.disconnect();
  }, [conversationFeed, loading, conversationOpen]);

  useEffect(() => {
    const root = thread.current;
    const boundary = historyBoundary.current;

    if (
      !root ||
      !boundary ||
      !hasOlder ||
      loadingOlder ||
      olderError ||
      loading ||
      !messages.length
    )
      return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && root.clientHeight > 0) requestOlder();
      },
      { root, rootMargin: "120px 0px" },
    );

    observer.observe(boundary);

    return () => observer.disconnect();
  }, [
    requestOlder,
    hasOlder,
    loadingOlder,
    olderError,
    loading,
    messages.length,
    activeId,
    conversationOpen,
  ]);

  async function send(suggestion?: { messageId: string; body: string }) {
    const body = suggestion?.body ?? draft.trim();
    const sentFiles = suggestion ? [] : files;

    if (
      (!body && !sentFiles.length) ||
      composerDisabled ||
      !activeId ||
      (!isTeam && pendingSendIds.current.has(activeId))
    )
      return;

    if (
      suggestion &&
      (suggestion.messageId !== suggestedMessage?.id ||
        respondedToSuggestion.current[activeId] === suggestion.messageId ||
        !suggestedMessage.replies.includes(body))
    )
      return;

    const request = generation.current();
    const conversationId = activeId;
    const sentDraft = draft;
    const previous = sendKeys.current[conversationId];
    const reviewMessageId =
      isTeam && !suggestion
        ? reviewForSend(
            reviewPins.current[conversationId],
            sentFiles.length > 0,
          )
        : undefined;

    const requestId =
      !suggestion &&
      previous &&
      previous.body === body &&
      previous.files.length === sentFiles.length &&
      previous.files.every((file, i) => file === sentFiles[i])
        ? previous.requestId
        : crypto.randomUUID();

    if (!suggestion)
      sendKeys.current[conversationId] = { body, files, requestId };

    if (isTeam) {
      if (suggestedMessage)
        respondedToSuggestion.current[conversationId] = suggestedMessage.id;

      if (!suggestion) {
        setDrafts((previous) => ({ ...previous, [conversationId]: "" }));
        delete reviewPins.current[conversationId];
        setFileDrafts((previous) => ({ ...previous, [conversationId]: [] }));
        delete sendKeys.current[conversationId];
      }

      void onSend(body, sentFiles, requestId, reviewMessageId);
      composer.current?.focus();

      return;
    }

    pendingSendIds.current.add(conversationId);
    setPendingSends((previous) => ({ ...previous, [conversationId]: true }));
    setSendError("");

    try {
      await onSend(body, sentFiles, requestId);
      delete sendKeys.current[conversationId];
      setFileDrafts((previous) =>
        previous[conversationId] === sentFiles
          ? { ...previous, [conversationId]: [] }
          : previous,
      );
      setDrafts((previous) =>
        previous[conversationId] === sentDraft
          ? { ...previous, [conversationId]: "" }
          : previous,
      );

      if (!generation.isCurrent(request)) return;

      notify("Message sent.");
    } catch (cause) {
      if (!generation.isCurrent(request)) return;

      setSendError(
        notifyError(cause, "Unable to send your message. Please try again."),
      );
    } finally {
      pendingSendIds.current.delete(conversationId);
      setPendingSends((previous) => ({ ...previous, [conversationId]: false }));
    }
  }

  return (
    <div
      className={`customer-messages messages-workspace ${conversationOpen ? "conversation-open" : ""}`}
    >
      <aside ref={inbox} tabIndex={0} aria-label="Conversations">
        {isTeam && onNewChat && (
          <div className="messages-sidebar-head">
            <Button
              variant="secondary"
              type="button"
              className="messages-new-chat"
              icon="plus"
              onClick={onNewChat}
              disabled={newChatBusy}
            >
              {newChatBusy ? "Starting…" : "New chat"}
            </Button>
          </div>
        )}
        {conversations.map((conversation) => {
          const name = isTeam
            ? conversation.eventType ||
              ((conversation.isOrganizerAssistant ||
                conversation.sharedWithOrganizer) &&
                conversation.organizerName) ||
              "General questions"
            : conversation.customerName;
          const conversationAvatar = isTeam
            ? initialsFromName(conversation.organizerName ?? "Organizer")
            : initialsFromName(conversation.customerName);

          return (
            <Button
              variant="plain"
              type="button"
              key={conversation.id}
              className={`conversation-row ${conversation.id === activeId ? "active" : ""}`}
              aria-pressed={conversation.id === activeId}
              onClick={() => onSelect(conversation.id)}
            >
              <Avatar
                className="conversation-row-avatar"
                tone={isTeam ? "accent" : "default"}
                initials={conversationAvatar}
              />
              <span className="conversation-copy">
                <span className="conversation-identity">
                  <strong title={name}>{name}</strong>
                  {!isTeam &&
                    conversation.bookingRequestId &&
                    conversation.eventType && (
                      <Badge
                        className="conversation-event"
                        title={conversation.eventType}
                      >
                        {conversation.eventType}
                      </Badge>
                    )}
                </span>
                {isTeam && conversation.bookingRequestId && (
                  <small className="conversation-reference">
                    {[
                      conversation.organizerName,
                      conversation.eventPreferredDate
                        ? `Requested ${bookingDate(conversation.eventPreferredDate)}`
                        : "Date to be arranged",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </small>
                )}
                <small className="conversation-preview">
                  {preview(conversation)}
                </small>
                {(drafts[conversation.id] ||
                  (fileDrafts[conversation.id]?.length ?? 0) > 0) && (
                  <small className="conversation-draft">Draft</small>
                )}
              </span>
              <span className="conversation-badges">
                <time
                  dateTime={conversation.updatedAt}
                  title={new Date(conversation.updatedAt).toLocaleString()}
                >
                  {dayKey(conversation.updatedAt) ===
                  dayKey(new Date().toISOString())
                    ? enPhTimeFormatter.format(new Date(conversation.updatedAt))
                    : `${dayLabel(conversation.updatedAt)} · ${enPhTimeFormatter.format(new Date(conversation.updatedAt))}`}
                </time>
                {conversation.unreadCount > 0 && (
                  <Badge
                    className="conversation-unread"
                    tone="accent"
                    variant="counter"
                    aria-label={`${conversation.unreadCount} unread messages`}
                  >
                    {conversation.unreadCount > 9
                      ? "9+"
                      : conversation.unreadCount}
                  </Badge>
                )}
                {viewerRole === "admin" && conversation.aiHandoff?.pending && (
                  <Badge tone="warning">Needs attention</Badge>
                )}
              </span>
            </Button>
          );
        })}
        {!loading && conversations.length === 0 && (
          <div className="messages-list-empty">
            <strong>
              {error ? "Could not load messages" : listEmpty.title}
            </strong>
            <p>{error || listEmpty.body}</p>
            {error && onRetry && (
              <Button
                variant="secondary"
                size="small"
                type="button"
                className="messages-retry"
                onClick={onRetry}
              >
                Try again
              </Button>
            )}
          </div>
        )}
        {conversationFeed && (
          <div className="messages-list-footer" ref={inboxBoundary}>
            {conversationFeed.error ? (
              <div role="alert">
                <p>{conversationFeed.error}</p>
                <Button
                  variant="secondary"
                  size="small"
                  onClick={conversationFeed.onLoadMore}
                >
                  Try again
                </Button>
              </div>
            ) : (
              <p role="status">
                {conversationFeed.pending || (loading && !conversations.length)
                  ? "Loading conversations…"
                  : conversationFeed.hasMore
                    ? "Scroll for more conversations"
                    : conversations.length
                      ? "All conversations loaded"
                      : ""}
              </p>
            )}
          </div>
        )}
      </aside>

      <section aria-label="Conversation">
        <header className="message-thread-head">
          <Button
            variant="plain"
            type="button"
            className="message-back"
            onClick={onBack}
            aria-label="Back to conversations"
          >
            <Icon name="chevron" size={16} />
            <span>Back</span>
          </Button>
          <Avatar tone={isTeam ? "accent" : "default"} initials={avatar} />
          <div className="message-thread-title">
            <h2 className="message-thread-name" title={activeName}>
              {activeName}
            </h2>
            <small title={activeDetail}>{activeDetail}</small>
          </div>
          {isTeam && active?.isOrganizerAssistant && onTalkToStaff && (
            <Button
              type="button"
              variant="secondary"
              aria-haspopup="dialog"
              onClick={() => setShareConversationId(active.id)}
            >
              Talk to staff
            </Button>
          )}
          {isTeam && active && !organizerChat && !active.bookingRequestId && (
            <Button
              variant="secondary"
              className="message-booking-action"
              aria-label="Create booking request"
              title="Create booking request"
              aria-haspopup="dialog"
              onClick={() => setBookingConversationId(active.id)}
            >
              <Icon name="plus" size={20} />
              <span>Create booking request</span>
            </Button>
          )}
          {active && hasHeaderControls && (
            <div
              className="message-head-actions"
              role="group"
              aria-label="Conversation controls"
            >
              {viewerRole === "admin" && (
                <>
                  {onToggleAi &&
                    (!active.sharedWithOrganizer || organizerWorkspace) && (
                      <MessageAiSwitch
                        enabled={active.aiEnabled}
                        saving={!!pendingAiToggle}
                        disabled={!!organizerWorkspace && sending}
                        showAction={!!organizerWorkspace}
                        onToggle={() =>
                          onToggleAi(
                            active.id,
                            !active.aiEnabled,
                            active.aiVersion,
                          )
                        }
                      />
                    )}
                  {active.aiHandoff && (
                    <div
                      className="message-handoff"
                      data-pending={active.aiHandoff.pending}
                    >
                      <InfoDisclosure
                        key={active.id}
                        icon={active.aiHandoff.pending ? "alert" : "users"}
                        label={
                          active.aiHandoff.pending
                            ? "Needs attention: View AI handoff details"
                            : "View AI handoff details"
                        }
                        hint={handoffReason[active.aiHandoff.reason]}
                      >
                        <div className="message-handoff-details">
                          <strong>
                            {handoffReason[active.aiHandoff.reason]}
                          </strong>
                          <div className="message-handoff-summary-label">
                            {active.sharedWithOrganizer
                              ? "Shared conversation"
                              : "AI summary"}
                          </div>
                          <p>{active.aiHandoff.summary}</p>
                          <Badge
                            tone={
                              active.aiHandoff.pending ? "warning" : "neutral"
                            }
                          >
                            {active.aiHandoff.pending
                              ? "Needs attention"
                              : "Taken over"}
                          </Badge>
                        </div>
                      </InfoDisclosure>
                    </div>
                  )}
                </>
              )}
              {active.bookingRequestId && (
                <Button
                  variant="secondary"
                  size="icon"
                  icon="info"
                  aria-label="Event details"
                  title="Event details"
                  aria-expanded={detailsOpen}
                  aria-controls={detailsOpen ? detailsPanelId : undefined}
                  onClick={() =>
                    setContext(
                      detailsOpen
                        ? null
                        : { conversationId: active.id, view: "details" },
                    )
                  }
                />
              )}
              {active.bookingRequestId &&
                !organizerWorkspace &&
                (
                  [
                    ["package", "box", "View current package"],
                    ["quotation", "clipboard", "View latest sent quotation"],
                  ] as const
                ).map(([view, icon, label]) => (
                  <Button
                    variant="secondary"
                    size="icon"
                    key={view}
                    icon={icon}
                    aria-label={label}
                    title={label}
                    onClick={() =>
                      setContext({ conversationId: active.id, view })
                    }
                  />
                ))}
            </div>
          )}
        </header>
        {active?.bookingRequestId && (
          <div className="message-event-context">
            <Icon name="calendar" size={16} />
            <strong>{active.eventType || "Event inquiry"}</strong>
            {active.eventPreferredDate && (
              <span>Requested {bookingDate(active.eventPreferredDate)}</span>
            )}
          </div>
        )}

        {error && (
          <div className="messages-error" role="alert">
            <span>{error}</span>
            {onRetry && (
              <Button variant="plain" type="button" onClick={onRetry}>
                Try again
              </Button>
            )}
          </div>
        )}

        <div
          className="message-thread"
          ref={thread}
          tabIndex={0}
          aria-label="Message history"
          aria-live="polite"
          onScroll={() => {
            const element = thread.current;

            if (element)
              nearBottom.current =
                element.scrollHeight -
                  element.scrollTop -
                  element.clientHeight <
                80;
          }}
        >
          {loading && messages.length === 0 && (
            <p className="messages-empty" role="status">
              Loading messages…
            </p>
          )}
          {!loading && !activeId && (
            <div className="messages-empty">
              <Icon name="message" size={22} />
              <strong>
                {conversations.length
                  ? "Select a conversation"
                  : listEmpty.title}
              </strong>
              <p>
                {conversations.length
                  ? "Choose a conversation to read and reply."
                  : listEmpty.body}
              </p>
            </div>
          )}
          {!loading && activeId && messages.length === 0 && (
            <div className="messages-empty">
              <Icon name="message" size={22} />
              <strong>{threadEmpty.title}</strong>
              <p>{threadEmpty.body}</p>
            </div>
          )}
          {historyNotice && <p role="status">{historyNotice}</p>}
          {hasOlder && onLoadOlder && (
            <div className="messages-history-boundary" ref={historyBoundary}>
              {olderError ? (
                <div role="alert">
                  <p>{olderError}</p>
                  <Button
                    variant="secondary"
                    size="small"
                    onClick={requestOlder}
                  >
                    Try again
                  </Button>
                </div>
              ) : (
                <p role="status">
                  {loadingOlder
                    ? "Loading earlier messages…"
                    : "Scroll up for earlier messages"}
                </p>
              )}
            </div>
          )}
          {!hasOlder && messages.length > 0 && (
            <p className="messages-history-start">Beginning of conversation</p>
          )}
          {messages.map((message, index) => {
            const mine = message.senderRole === viewerRole;
            const showDay =
              index === 0 ||
              dayKey(message.createdAt) !==
                dayKey(messages[index - 1].createdAt);

            return (
              <Fragment key={message.id}>
                {showDay && (
                  <span className="chat-time">
                    {dayLabel(message.createdAt)}
                  </span>
                )}
                <div
                  className={`message ${mine ? "customer-message" : "bot"}`}
                  data-message-id={message.id}
                >
                  {message.quotationId ? (
                    <div className="message-quotation">
                      <span className="message-quotation-icon">
                        <Icon name="clipboard" size={22} />
                      </span>
                      <div>
                        <strong>Quotation</strong>
                        <p>{message.body}</p>
                        <Button
                          variant="secondary"
                          onClick={() => setQuotationId(message.quotationId)}
                        >
                          View quotation
                          <Icon name="arrow" size={16} />
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <Markdown source={message.body} variant="message" />
                  )}
                  <MessageImages
                    message={{
                      ...message,
                      pendingFiles:
                        message.pendingFiles ??
                        localImageFiles?.get(message.id),
                    }}
                  />
                  <MessageProcessing
                    message={message}
                    onRetry={
                      viewerRole === "admin" ||
                      message.senderRole === "customer"
                        ? onRetryProcessing
                        : undefined
                    }
                  />
                  {failedMessageIds.includes(message.id) && (
                    <div className="message-delivery-error" role="alert">
                      {failedMessageErrors[message.id] ||
                        "Delivery could not be confirmed."}{" "}
                      {onRetryMessage && (
                        <Button
                          variant="link"
                          onClick={() => onRetryMessage(message.id)}
                        >
                          Retry
                        </Button>
                      )}
                    </div>
                  )}
                  <small className="message-meta">
                    {!mine &&
                      `${message.senderRole === "assistant" ? assistantLabel : message.senderName} · `}
                    {enPhTimeFormatter.format(new Date(message.createdAt))}
                  </small>
                </div>
                {message.senderRole === "assistant" && (
                  <>
                    <CatalogRecommendations
                      recommendations={message.catalogRecommendations}
                    />
                    {viewerRole === "customer" && (
                      <CatalogBrowseActions
                        message={message}
                        threadRef={thread}
                      />
                    )}
                  </>
                )}
                {suggestedMessage?.id === message.id &&
                  activeId &&
                  respondedToSuggestion.current[activeId] !== message.id && (
                    <SuggestedReplies
                      replies={suggestedMessage.replies}
                      onSelect={(body) =>
                        void send({ messageId: message.id, body })
                      }
                    />
                  )}
              </Fragment>
            );
          })}
          {aiReplyPending && (
            <div className="message bot message-typing">
              <AssistantTyping />
            </div>
          )}
        </div>

        {sendError && (
          <p className="messages-send-error" role="alert">
            {sendError}
          </p>
        )}

        <form
          className="message-composer"
          onSubmit={(event) => {
            event.preventDefault();
            void send();
          }}
        >
          <span id={composerShortcutId} className="sr-only">
            Enter to send. Shift plus Enter for a new line.
          </span>
          {showSharingNotice && (
            <p id={sharingNoticeId} className="message-sharing-notice">
              Asking to talk to staff shares this chat with the organizer.
            </p>
          )}
          <MessageAttachments
            files={files}
            textOnly={!!organizerWorkspace || active?.textOnly === true}
            onChange={(next) =>
              activeId &&
              setFileDrafts((previous) => ({ ...previous, [activeId]: next }))
            }
            disabled={composerDisabled}
          >
            <Textarea
              variant="plain"
              ref={composer}
              rows={1}
              aria-label="Write a message"
              aria-describedby={
                showSharingNotice
                  ? `${composerShortcutId} ${sharingNoticeId}`
                  : composerShortcutId
              }
              placeholder="Message…"
              value={draft}
              disabled={composerDisabled}
              maxLength={MAX_MESSAGE_BODY_LENGTH}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (
                  event.key === "Enter" &&
                  !event.shiftKey &&
                  !event.nativeEvent.isComposing
                ) {
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }
              }}
            />
            <Button
              type="submit"
              className="message-send"
              icon="arrow"
              pending={!isTeam && sending}
              aria-label="Send message"
              title="Send message"
              disabled={composerDisabled || (!draft.trim() && !files.length)}
            >
              <span>Send</span>
            </Button>
          </MessageAttachments>
        </form>
      </section>
      {shareConversationId && shareConversationId === active?.id && (
        <Dialog
          title="Talk to staff"
          intro={`Share this conversation, including earlier messages and attachments, with ${activeName} staff. They can reply here. AI replies pause until staff turns them back on.${
            active.bookingRequestId
              ? ""
              : " Any inquiry draft will stay unsubmitted."
          }`}
          onClose={() => {
            if (!sharingConversation) setShareConversationId(null);
          }}
          actions={
            <>
              <Button
                type="button"
                variant="secondary"
                disabled={sharingConversation}
                onClick={() => setShareConversationId(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                pending={sharingConversation}
                disabled={sharingConversation}
                onClick={() => void confirmOrganizerHandoff()}
              >
                Share and talk to staff
              </Button>
            </>
          }
        />
      )}
      {visibleQuotationId && (
        <Dialog
          title="Quotation"
          onClose={() => {
            setQuotationId(null);

            if (requestedQuotationId) {
              const url = new URL(window.location.href);
              url.searchParams.delete("quotation");
              navigateWorkspace(
                `${url.pathname}${url.search}${url.hash}`,
                true,
              );
            }
          }}
        >
          <Quotations
            key={visibleQuotationId}
            quotationId={visibleQuotationId}
            bookingId={active?.bookingRequestId ?? undefined}
            admin={!isTeam}
          />
        </Dialog>
      )}
      {bookingConversationId && bookingConversationId === active?.id && (
        <ConversationBooking
          conversationId={bookingConversationId}
          onClose={() => {
            setBookingConversationId(null);
            onBookingClosed?.();
          }}
          onSubmitted={() => onBookingSubmitted?.()}
        />
      )}
      {context?.conversationId === activeId && active?.bookingRequestId && (
        <ConversationContext
          key={`${active.id}:${context.view}`}
          bookingId={active.bookingRequestId}
          conversationId={active.id}
          admin={!isTeam}
          view={context.view}
          panelId={detailsPanelId}
          organizerId={organizerWorkspace?.id}
          organizerName={organizerWorkspace?.name ?? active.organizerName}
          onClose={() => setContext(null)}
        />
      )}
    </div>
  );
}
