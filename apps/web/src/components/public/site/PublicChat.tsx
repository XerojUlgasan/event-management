import {
  AssistantTyping,
  Button,
  Icon,
  Markdown,
  Textarea,
} from "@event-management/ui";
import { MAX_MESSAGE_BODY_LENGTH } from "@event-management/contracts/limits/messages";
import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
} from "react";
import { AuthDialog } from "../../auth/AuthDialog";
import { canUseCustomerWorkspace } from "../../app/routes";
import { claimGuestChat } from "../../../lib/data/messages/guest";
import type { Profile } from "../../../lib/data/auth/session";
import { LOGIN_PATH } from "../../../lib/navigation/login-continuation";
import { getMe } from "../../../lib/data/auth/session";
import {
  getMyStorefrontConversation,
  type ChatMessage,
} from "../../../lib/data/messages/conversations";
import {
  getGuestChat,
  sendGuestMessage,
  retryGuestMessageProcessing,
  type GuestThread,
} from "../../../lib/data/messages/guest";
import { ApiError } from "../../../lib/http/request";
import {
  customerConversationPath,
  storefrontCustomerPath,
} from "../../../lib/navigation/workspace-navigation";
import {
  addGuestSentMessages,
  guestRemaining,
  guestReservedSends,
  mergeGuestAllowance,
  mergeGuestThread,
  acknowledgeGuestSends,
  openStorefrontGuestChat,
  prepareGuestSend,
} from "../../../lib/services/messages/guest-thread";
import {
  MessageAttachments,
  MessageImages,
} from "../../messages/MessageImages";
import { MessageProcessing } from "../../messages/MessageProcessing";
import { CatalogRecommendations } from "../../messages/CatalogRecommendations";
import { CatalogBrowseActions } from "../../messages/CatalogBrowseActions";
import { SuggestedReplies } from "../../messages/SuggestedReplies";
import {
  hasLocalReplyPending,
  hasObservedReply,
  reconcilePendingReplies,
} from "../../../lib/services/messages/pending-replies";
import { assertCursorMoved } from "../../../lib/services/messages/older-page";
import { latestSuggestedReplyMessage } from "../../../lib/services/messages/suggested-replies";

async function currentProfile() {
  try {
    return await getMe();
  } catch (cause) {
    if (!(cause instanceof ApiError && cause.status === 401)) throw cause;
  }
}

export default function PublicChat({
  organizerSlug,
  organizerId,
  organizerName,
  resumeOnly = false,
}: {
  organizerSlug: string;
  organizerId?: string;
  organizerName: string;
  resumeOnly?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [canOpen, setCanOpen] = useState(!resumeOnly);
  const [signInHref, setSignInHref] = useState<string | null>(null);
  const [thread, setThread] = useState<GuestThread | null>(null);
  const [loading, setLoading] = useState(false);
  const [outbox, setOutbox] = useState<
    Record<
      string,
      {
        body: string;
        files: File[];
        createdAt: string;
        failed: boolean;
        error?: string;
        definitelyUnsent?: boolean;
        loginRequired?: boolean;
        expired?: boolean;
      }
    >
  >({});
  const outboxRef = useRef(outbox);
  const [pendingReplies, setPendingReplies] = useState<
    Record<string, { conversationId: string; aiVersion: number }>
  >({});
  const localFiles = useRef(new Map<string, File[]>());

  const updateOutbox = (update: (current: typeof outbox) => typeof outbox) => {
    outboxRef.current = update(outboxRef.current);
    setOutbox(outboxRef.current);
  };

  const draftInput = useRef<HTMLTextAreaElement>(null);
  const [olderBusy, setOlderBusy] = useState(false);
  const [error, setError] = useState("");
  const [expired, setExpired] = useState(false);
  const [admin, setAdmin] = useState(false);
  const [draft, setDraft] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [newMessages, setNewMessages] = useState(false);
  const messageList = useRef<HTMLDivElement>(null);
  const nearBottom = useRef(true);
  const scrollOnOpen = useRef(true);
  const lastMessageId = useRef<string | null>(null);
  const respondedToSuggestion = useRef<string | null>(null);
  const olderAnchor = useRef<{ id: string; top: number } | null>(null);
  const threadRef = useRef(thread);
  threadRef.current = thread;
  const polling = useRef(false);
  const successfulPolls = useRef(0);
  const opening = useRef(false);
  const revision = useRef(0);

  useEffect(() => {
    if (!resumeOnly) return;

    let active = true;

    // Offer the chat only to visitors who already started one here.
    const findExistingChat = async () => {
      const profile = await currentProfile();

      if (!profile)
        await openStorefrontGuestChat(organizerSlug, undefined, true);
      else if (canUseCustomerWorkspace(profile))
        await getMyStorefrontConversation(organizerSlug, true);
      else return;

      if (active) setCanOpen(true);
    };

    void findExistingChat().catch(() => {
      // No chat was found, or it could not be checked. Keep the button hidden.
    });

    return () => {
      active = false;
    };
  }, [organizerSlug, resumeOnly]);

  const openChat = async () => {
    setOpen(true);
    scrollOnOpen.current = true;

    if (opening.current) return;

    opening.current = true;
    setLoading(true);
    setError("");
    setExpired(false);

    try {
      const profile = await currentProfile();

      if (profile && !canUseCustomerWorkspace(profile)) {
        setThread(null);
        updateOutbox(() => ({}));
        setAdmin(true);

        return;
      }

      if (profile) {
        setThread(null);
        updateOutbox(() => ({}));
        const { conversation } = await getMyStorefrontConversation(
          organizerSlug,
          resumeOnly,
        );

        window.location.assign(
          storefrontCustomerPath(
            customerConversationPath(conversation.id),
            organizerSlug,
          ),
        );

        return;
      }

      setAdmin(false);

      const result = await openStorefrontGuestChat(
        organizerSlug,
        organizerId,
        resumeOnly,
      );

      if (
        threadRef.current &&
        threadRef.current.conversation.id !== result.conversation.id
      ) {
        updateOutbox(() => ({}));
        setDraft("");
        setFiles([]);
      }

      if (threadRef.current?.conversation.id === result.conversation.id) {
        updateOutbox((current) => {
          const next = { ...current };
          result.messages.forEach((message) => delete next[message.id]);

          return next;
        });
      }

      setThread((current) => {
        const merged = mergeGuestThread(current, result);

        if (!current || current.conversation.id !== result.conversation.id)
          return merged;

        return {
          ...merged,
          guest: {
            ...merged.guest,
            remainingMessages: mergeGuestAllowance(
              current.guest.remainingMessages,
              merged.guest.remainingMessages,
            ),
            loginRequired:
              current.guest.loginRequired || merged.guest.loginRequired,
          },
        };
      });
    } catch (cause) {
      // Having no earlier chat is an expected answer, shown in the panel body.
      if (!(resumeOnly && cause instanceof ApiError && cause.status === 404))
        setError("Unable to open chat. Please try again.");
    } finally {
      opening.current = false;
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!open || loading || !thread || expired) return;

    const id = thread.conversation.id;
    let active = true;

    const poll = async () => {
      if (polling.current) return;

      polling.current = true;
      const started = revision.current;

      try {
        const result = await getGuestChat(id);

        if (active && started === revision.current) {
          successfulPolls.current++;
          setPendingReplies((current) =>
            reconcilePendingReplies(
              current,
              result.conversation,
              result.messages,
            ),
          );
          updateOutbox((current) => {
            const next = { ...current };
            result.messages.forEach((message) => delete next[message.id]);

            return next;
          });
          setThread((current) => {
            const merged = mergeGuestThread(current, result);

            if (!current || current.conversation.id !== id) return merged;

            return {
              ...merged,
              guest: {
                ...merged.guest,
                remainingMessages: mergeGuestAllowance(
                  current.guest.remainingMessages,
                  merged.guest.remainingMessages,
                ),
                loginRequired:
                  current.guest.loginRequired || merged.guest.loginRequired,
              },
            };
          });
          updateOutbox((current) =>
            acknowledgeGuestSends(current, result.messages),
          );
          setError("");
        }
      } catch (cause) {
        if (active && started === revision.current) {
          if (cause instanceof ApiError && cause.status === 410) {
            setExpired(true);
            setError(
              "This conversation has expired. Start a new chat to continue.",
            );
          } else setError("Unable to refresh messages. We will keep trying.");
        }
      } finally {
        polling.current = false;
      }
    };

    const timer = window.setInterval(() => void poll(), 5000);

    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [open, loading, thread?.conversation.id, expired]);
  const aiReplyPending =
    !expired &&
    !!thread?.conversation.aiEnabled &&
    (!!thread.conversation.aiReplyPending ||
      hasLocalReplyPending(pendingReplies, thread.conversation));
  const remainingMessages = guestRemaining(
    thread?.guest.remainingMessages ?? 0,
    guestReservedSends(outbox),
  );

  const suggestedMessage =
    thread &&
    !aiReplyPending &&
    !expired &&
    !thread.guest.loginRequired &&
    remainingMessages > 0 &&
    !Object.values(outbox).some((item) => !item.failed)
      ? latestSuggestedReplyMessage(thread.messages)
      : undefined;

  useLayoutEffect(() => {
    const element = messageList.current;

    if (!open || loading || admin || !thread || !element) return;

    const last =
      Object.keys(outbox).at(-1) ?? thread.messages.at(-1)?.id ?? null;
    const anchor = olderAnchor.current;

    if (anchor) {
      const row = [
        ...element.querySelectorAll<HTMLElement>("[data-message-id]"),
      ].find((item) => item.dataset.messageId === anchor.id);

      if (row)
        element.scrollTop += row.getBoundingClientRect().top - anchor.top;

      olderAnchor.current = null;
    } else if (scrollOnOpen.current || nearBottom.current) {
      element.scrollTop = element.scrollHeight;
      nearBottom.current = true;
      setNewMessages(false);
    } else if (last && last !== lastMessageId.current) {
      setNewMessages(true);
    }

    scrollOnOpen.current = false;
    lastMessageId.current = last;
  }, [open, loading, admin, thread, outbox, aiReplyPending]);

  const deliver = async (
    conversationId: string,
    item: { body: string; files: File[]; requestId: string; createdAt: string },
  ) => {
    const initial = threadRef.current?.conversation;

    if (initial?.id === conversationId && initial.aiEnabled)
      setPendingReplies((current) => ({
        ...current,
        [item.requestId]: { conversationId, aiVersion: initial.aiVersion },
      }));

    if (item.files.length) localFiles.current.set(item.requestId, item.files);

    updateOutbox((current) => ({
      ...current,
      [item.requestId]: {
        body: item.body,
        files: item.files,
        createdAt: item.createdAt,
        failed: false,
      },
    }));
    revision.current++;

    try {
      const result = await sendGuestMessage(
        conversationId,
        item.body,
        item.requestId,
        item.files,
      );
      revision.current++;
      setThread((current) =>
        current && current.conversation.id === conversationId
          ? {
              ...current,
              conversation: {
                ...current.conversation,
                aiReplyPending:
                  current.conversation.aiReplyPending ||
                  (current.conversation.aiEnabled &&
                    current.conversation.aiVersion === initial?.aiVersion &&
                    !!result.message.processing?.replyPending &&
                    !hasObservedReply(current.messages, item.requestId) &&
                    !current.messages.some(
                      (message) =>
                        message.id === item.requestId &&
                        ["completed", "failed", "suppressed"].includes(
                          message.processing?.status ?? "",
                        ),
                    )),
              },
              guest: {
                ...result.guest,
                remainingMessages: mergeGuestAllowance(
                  current.guest.remainingMessages,
                  result.guest.remainingMessages,
                ),
                loginRequired:
                  current.guest.loginRequired || result.guest.loginRequired,
              },
              messages: addGuestSentMessages(
                current.messages,
                result.assistantMessage
                  ? [result.message, result.assistantMessage]
                  : [result.message],
              ),
            }
          : current,
      );
      updateOutbox((current) => {
        const next = { ...current };
        delete next[item.requestId];

        return next;
      });

      if (threadRef.current?.conversation.id !== conversationId) return;

      if (result.assistantError)
        setError(
          "Your message was saved, but the assistant could not reply. Try again or use the storefront inquiry form.",
        );
    } catch (cause) {
      if (threadRef.current?.conversation.id !== conversationId) return;

      updateOutbox((current) =>
        current[item.requestId]
          ? {
              ...current,
              [item.requestId]: {
                body: item.body,
                files: item.files,
                createdAt: item.createdAt,
                failed: true,
                definitelyUnsent:
                  item.files.length > 0 &&
                  cause instanceof ApiError &&
                  [400, 413].includes(cause.status),
                error:
                  cause instanceof ApiError &&
                  (cause.code === "storefront_closed" ||
                    (item.files.length > 0 &&
                      [400, 413].includes(cause.status)))
                    ? cause.message
                    : undefined,
                expired: cause instanceof ApiError && cause.status === 410,
                loginRequired:
                  cause instanceof ApiError &&
                  cause.status === 409 &&
                  cause.code === "login_required",
              },
            }
          : current,
      );

      if (cause instanceof ApiError && cause.status === 410) {
        setExpired(true);
        setError(
          "This conversation has expired. Start a new chat to continue.",
        );
      } else if (
        cause instanceof ApiError &&
        cause.status === 409 &&
        cause.code === "login_required"
      ) {
        setThread((current) =>
          current?.conversation.id === conversationId
            ? {
                ...current,
                guest: {
                  ...current.guest,
                  loginRequired: true,
                  remainingMessages: 0,
                },
              }
            : current,
        );
        setError("Sign in to continue this conversation.");
      }
    } finally {
      setPendingReplies((current) => {
        const next = { ...current };
        delete next[item.requestId];

        return next;
      });
    }
  };

  const send = (suggestion?: { messageId: string; body: string }) => {
    const current = threadRef.current;

    if (
      !current ||
      expired ||
      current.guest.loginRequired ||
      guestRemaining(
        current.guest.remainingMessages,
        guestReservedSends(outboxRef.current),
      ) === 0
    )
      return;

    const latest = latestSuggestedReplyMessage(current.messages);

    if (
      suggestion &&
      ((current.conversation.aiEnabled &&
        (current.conversation.aiReplyPending ||
          hasLocalReplyPending(pendingReplies, current.conversation))) ||
        Object.values(outboxRef.current).some((item) => !item.failed) ||
        suggestion.messageId !== latest?.id ||
        respondedToSuggestion.current === suggestion.messageId ||
        !latest.replies.includes(suggestion.body))
    )
      return;

    const item = prepareGuestSend(
      null,
      suggestion?.body ?? draft,
      () => crypto.randomUUID(),
      suggestion ? [] : files,
    );

    if (!item) return;

    if (latest) respondedToSuggestion.current = latest.id;

    if (!suggestion) {
      setDraft("");
      setFiles([]);
    }

    setError("");
    void deliver(current.conversation.id, {
      ...item,
      files: item.files ?? [],
      createdAt: new Date().toISOString(),
    });
    draftInput.current?.focus();
  };

  const loadOlder = async () => {
    const current = threadRef.current;

    if (!current?.nextCursor || olderBusy) return;

    setOlderBusy(true);
    const started = ++revision.current;

    try {
      const older = await getGuestChat(
        current.conversation.id,
        current.nextCursor,
      );
      assertCursorMoved(older.nextCursor, current.nextCursor);

      if (started === revision.current) {
        updateOutbox((items) => {
          const next = { ...items };
          older.messages.forEach((message) => delete next[message.id]);

          return next;
        });
        const row =
          messageList.current?.querySelector<HTMLElement>("[data-message-id]");

        if (row?.dataset.messageId)
          olderAnchor.current = {
            id: row.dataset.messageId,
            top: row.getBoundingClientRect().top,
          };

        setThread((value) => mergeGuestThread(value, older, true));
      }
    } catch {
      setError("Unable to load older messages. Please try again.");
    } finally {
      setOlderBusy(false);
    }
  };

  const openGuestSignIn = (event: MouseEvent<HTMLAnchorElement>) => {
    if (
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return;

    event.preventDefault();
    setSignInHref(event.currentTarget.getAttribute("href"));
  };

  const guestSignInHref = thread ? LOGIN_PATH : undefined;

  const continueGuestConversation = (profile: Profile) => {
    const conversation = threadRef.current?.conversation;

    setSignInHref(null);

    if (!conversation) return;

    if (!canUseCustomerWorkspace(profile)) {
      setError(
        "This conversation can only be continued with a customer account.",
      );

      return;
    }

    setError("");
    void claimGuestChat(conversation.id)
      .then(({ conversationId, organizerSlug }) => {
        window.location.assign(
          storefrontCustomerPath(
            customerConversationPath(conversationId),
            organizerSlug,
          ),
        );
      })
      .catch(() => {
        setError(
          "You are signed in, but we could not attach this conversation. Retry, or continue to your workspace.",
        );
      });
  };

  return (
    <>
      {canOpen && (
        <Button
          variant="plain"
          className="amac-text-link public-chat-trigger"
          aria-expanded={open}
          onClick={() => void openChat()}
        >
          {resumeOnly ? "Open an existing chat" : "Chat with us"}
        </Button>
      )}
      {open && (
        <section
          className="chat-panel public-chat-panel"
          aria-label={`Chat with ${organizerName}`}
        >
          <header className="chat-header">
            <div className="chat-header-copy">
              <strong>Chat with us</strong>
              <small>{organizerName}</small>
            </div>
            <Button
              variant="plain"
              className="chat-close"
              aria-label="Close chat"
              onClick={() => setOpen(false)}
            >
              <Icon name="close" />
            </Button>
          </header>
          <div
            ref={messageList}
            className="chat-body chat-messages"
            aria-live="polite"
            onScroll={(event) => {
              const el = event.currentTarget;
              nearBottom.current =
                el.scrollHeight - el.scrollTop - el.clientHeight < 80;

              if (nearBottom.current) setNewMessages(false);
            }}
          >
            {loading && <p>Opening chat…</p>}
            {admin && (
              <p>
                You are signed in as an administrator.{" "}
                <a href="/app/messages">Open Messages</a>.
              </p>
            )}
            {!loading && !admin && !thread && (
              <>
                <p>
                  {resumeOnly && !error
                    ? "No existing conversation is available for this storefront."
                    : "Chat is unavailable."}
                </p>
                <Button variant="secondary" onClick={() => void openChat()}>
                  Try again
                </Button>
              </>
            )}
            {!loading && !admin && thread && (
              <>
                {!expired && (
                  <p>
                    <a
                      className="cl-action-link cl-action-link--text"
                      href={guestSignInHref}
                      aria-haspopup="dialog"
                      onClick={openGuestSignIn}
                    >
                      Sign in to continue your chat
                    </a>
                  </p>
                )}
                {thread.nextCursor && (
                  <Button
                    variant="link"
                    disabled={olderBusy}
                    onClick={() => void loadOlder()}
                  >
                    {olderBusy ? "Loading…" : "Load older messages"}
                  </Button>
                )}
                {!thread.messages.length && !Object.keys(outbox).length && (
                  <p>Ask about your event or a package.</p>
                )}
                {addGuestSentMessages(
                  thread.messages,
                  Object.entries(outbox).map(([id, item]): ChatMessage => ({
                    id,
                    body: item.body,
                    pendingFiles: item.files,
                    createdAt: item.createdAt,
                    quotationId: null,
                    senderId: null,
                    senderRole: "customer",
                    senderName: "You",
                    readAt: null,
                  })),
                ).map((message) => {
                  const item = outbox[message.id];

                  const bubble = (
                    <div
                      data-message-id={message.id}
                      className={`message ${message.senderRole === "customer" ? "customer-message" : "bot"}`}
                    >
                      <strong>
                        {message.senderRole === "customer"
                          ? "You"
                          : message.senderRole === "assistant"
                            ? "AI assistant"
                            : message.senderName}
                      </strong>
                      <div className="public-chat-message-body">
                        <Markdown source={message.body} variant="message" />
                      </div>
                      <MessageImages
                        message={{
                          ...message,
                          pendingFiles:
                            message.pendingFiles ??
                            localFiles.current.get(message.id),
                        }}
                      />
                      <MessageProcessing
                        message={message}
                        onRetry={
                          message.senderRole === "customer"
                            ? async (messageId) => {
                                const id = thread.conversation.id;
                                const aiVersion = thread.conversation.aiVersion;
                                const pollAtStart = successfulPolls.current;
                                const result =
                                  await retryGuestMessageProcessing(
                                    id,
                                    messageId,
                                  );
                                revision.current++;
                                setThread((current) =>
                                  current?.conversation.id === id
                                    ? {
                                        ...current,
                                        conversation: {
                                          ...current.conversation,
                                          aiReplyPending:
                                            current.conversation
                                              .aiReplyPending ||
                                            (current.conversation.aiEnabled &&
                                              current.conversation.aiVersion ===
                                                aiVersion &&
                                              !!result.message.processing
                                                ?.replyPending &&
                                              !hasObservedReply(
                                                current.messages,
                                                messageId,
                                              ) &&
                                              !(
                                                successfulPolls.current >
                                                  pollAtStart &&
                                                current.messages.some(
                                                  (item) =>
                                                    item.id === messageId &&
                                                    [
                                                      "completed",
                                                      "failed",
                                                      "suppressed",
                                                    ].includes(
                                                      item.processing?.status ??
                                                        "",
                                                    ),
                                                )
                                              )),
                                        },
                                        messages: current.messages.map(
                                          (item) =>
                                            item.id === result.message.id &&
                                            !hasObservedReply(
                                              current.messages,
                                              messageId,
                                            ) &&
                                            !(
                                              successfulPolls.current >
                                                pollAtStart &&
                                              [
                                                "completed",
                                                "failed",
                                                "suppressed",
                                              ].includes(
                                                item.processing?.status ?? "",
                                              )
                                            )
                                              ? result.message
                                              : item,
                                        ),
                                      }
                                    : current,
                                );
                              }
                            : undefined
                        }
                      />
                      {item?.failed && (
                        <div className="message-delivery-error" role="alert">
                          {item.expired ? (
                            "Not sent. This conversation has expired."
                          ) : item.loginRequired ? (
                            "Not sent. Sign in to continue."
                          ) : (
                            <>
                              {item.error || "Delivery could not be confirmed."}{" "}
                              {!expired && (
                                <Button
                                  variant="link"
                                  onClick={() =>
                                    void deliver(thread.conversation.id, {
                                      body: item.body,
                                      files: item.files,
                                      requestId: message.id,
                                      createdAt: item.createdAt,
                                    })
                                  }
                                >
                                  Retry
                                </Button>
                              )}
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  );

                  return (
                    <Fragment key={message.id}>
                      {bubble}
                      {message.senderRole === "assistant" && (
                        <>
                          <CatalogRecommendations
                            recommendations={message.catalogRecommendations}
                          />
                          <CatalogBrowseActions
                            organizerSlug={organizerSlug}
                            message={message}
                            threadRef={messageList}
                          />
                        </>
                      )}
                      {suggestedMessage?.id === message.id &&
                        respondedToSuggestion.current !== message.id && (
                          <SuggestedReplies
                            replies={suggestedMessage.replies}
                            onSelect={(body) =>
                              send({ messageId: message.id, body })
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
                {thread.guest.loginRequired && !expired && (
                  <div className="chat-signin">
                    <strong>Continue your conversation</strong>
                    <p>
                      Sign in or create an account to keep chatting. Your
                      conversation will be waiting for you.
                    </p>
                    <a
                      className="button button-primary"
                      href={guestSignInHref}
                      aria-haspopup="dialog"
                      onClick={openGuestSignIn}
                    >
                      Sign in to continue
                    </a>
                  </div>
                )}
                {expired && (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      updateOutbox(() => ({}));
                      setThread(null);
                      setDraft("");
                      setFiles([]);
                      void openChat();
                    }}
                  >
                    {resumeOnly
                      ? "Check for an existing chat"
                      : "Start a new chat"}
                  </Button>
                )}
              </>
            )}
            {error && (
              <p className="chat-error" role="alert">
                {error}
              </p>
            )}
          </div>
          {newMessages && !loading && !admin && thread && (
            <Button
              variant="link"
              onClick={() => {
                if (messageList.current)
                  messageList.current.scrollTop =
                    messageList.current.scrollHeight;

                nearBottom.current = true;
                setNewMessages(false);
              }}
            >
              View new messages
            </Button>
          )}
          {!loading &&
            !admin &&
            thread &&
            !thread.guest.loginRequired &&
            !expired && (
              <form
                className="chat-input"
                onSubmit={(event) => {
                  event.preventDefault();
                  void send();
                }}
              >
                <MessageAttachments
                  files={files}
                  onChange={setFiles}
                  textOnly={thread.conversation.textOnly}
                />
                <Textarea
                  variant="plain"
                  rows={1}
                  ref={draftInput}
                  aria-label="Your message"
                  placeholder="Write a message…"
                  value={draft}
                  maxLength={MAX_MESSAGE_BODY_LENGTH}
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (
                      event.key === "Enter" &&
                      !event.shiftKey &&
                      !event.nativeEvent.isComposing
                    ) {
                      event.preventDefault();
                      send();
                    }
                  }}
                />
                <Button
                  type="submit"
                  disabled={
                    (!draft.trim() && !files.length) || remainingMessages === 0
                  }
                  aria-label="Send message"
                  icon="arrow"
                ></Button>
              </form>
            )}
          {!loading &&
            !admin &&
            thread &&
            !thread.guest.loginRequired &&
            !expired && (
              <div className="handover">
                {remainingMessages} guest messages remaining
              </div>
            )}
        </section>
      )}
      {signInHref && (
        <AuthDialog
          title="Continue your conversation"
          intro="Sign in with a customer account to keep chatting."
          onClose={() => setSignInHref(null)}
          onAuthenticated={continueGuestConversation}
        />
      )}
    </>
  );
}
