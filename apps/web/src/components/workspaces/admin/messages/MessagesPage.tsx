import { navigateWorkspace } from "../../../../lib/navigation/workspace-navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { useNotifications } from "@event-management/ui";

import {
  getAdminConversation,
  getAdminConversations,
  sendAdminMessage,
  type ChatThread,
} from "../../../../lib/data/messages/conversations";
import { useConversationList } from "../../../../lib/services/messages/use-conversation-list";
import { assertCursorMoved } from "../../../../lib/services/messages/older-page";
import { conversationLoadError } from "../../../../lib/services/messages/load-error";
import {
  startVisiblePolling,
  useRealtimeThread,
  useThreadVisible,
} from "../../../../lib/services/messages/use-realtime-thread";
import { MessagesWorkspace } from "../../../messages/MessagesWorkspace";
import {
  addSentMessages,
  mergePolledThread,
  prependOlder,
} from "../../../../lib/services/messages/merge-thread";

export function MessagesPage({
  requestedConversation,
}: {
  requestedConversation: string | null;
}) {
  const { notifyError } = useNotifications();
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;

    return () => {
      mounted.current = false;
    };
  }, []);
  const threadFailure = useRef("");
  const activeIdRef = useRef<string | null>(null);
  const loadingThreadRequest = useRef<{
    id: string;
    generation: number;
  } | null>(null);
  const threadGeneration = useRef(0);
  const pollingState = useRef({ guest: false, visible: false });
  const reloadRequested = useRef(false);
  const localMessages = useRef(new Set<string>());
  const inbox = useConversationList(getAdminConversations);
  const { conversations, setConversations } = inbox;
  const [activeId, setActiveId] = useState<string | null>(
    requestedConversation,
  );
  const routeConversation = useRef(requestedConversation);
  activeIdRef.current = activeId;
  const [thread, setThread] = useState<ChatThread | null>(null);
  const [loadingThread, setLoadingThread] = useState(false);
  const [threadError, setThreadError] = useState("");
  const [conversationOpen, setConversationOpen] = useState(
    !!requestedConversation,
  );
  useEffect(() => {
    if (!requestedConversation && !routeConversation.current) return;

    routeConversation.current = requestedConversation;
    setActiveId(requestedConversation);
    setConversationOpen(!!requestedConversation);
  }, [requestedConversation]);
  const [historyNotice, setHistoryNotice] = useState("");
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderError, setOlderError] = useState("");
  const olderRequest = useRef(0);
  const olderPending = useRef(false);

  const loadThread: (id: string) => Promise<void> = useCallback(
    async (id: string) => {
      if (activeIdRef.current !== id) return;

      if (
        !pollingState.current.guest &&
        (!pollingState.current.visible ||
          document.visibilityState !== "visible")
      )
        return;

      const generation = threadGeneration.current;

      if (
        loadingThreadRequest.current?.id === id &&
        loadingThreadRequest.current.generation === generation
      ) {
        reloadRequested.current = true;

        return;
      }

      const request = { id, generation };
      loadingThreadRequest.current = request;
      setLoadingThread(true);

      try {
        const response = await getAdminConversation(id);

        if (
          !mounted.current ||
          activeIdRef.current !== id ||
          generation !== threadGeneration.current
        )
          return;

        const result = response;
        const unacknowledged = new Set(localMessages.current);
        result.messages.forEach((message) =>
          localMessages.current.delete(message.id),
        );
        setThread((current) => {
          const merged = mergePolledThread(
            current,
            result,
            new Set([...unacknowledged, ...localMessages.current]),
          );

          if (merged.gap)
            setHistoryNotice(
              "New messages arrived while you were away. Earlier history was reset; scroll up to see it.",
            );

          return merged.thread;
        });
        setConversations((current) =>
          current.map((item) => (item.id === id ? result.conversation : item)),
        );
        setThreadError("");
        threadFailure.current = "";
      } catch (cause) {
        if (
          !mounted.current ||
          activeIdRef.current !== id ||
          generation !== threadGeneration.current
        )
          return;

        const message = conversationLoadError(
          cause,
          "Unable to load or refresh this conversation. Please try again.",
        );
        setThreadError(message);
        const key = `${id}:${message}`;

        if (threadFailure.current !== key) {
          threadFailure.current = key;
          notifyError(message);
        }
      } finally {
        if (loadingThreadRequest.current === request)
          loadingThreadRequest.current = null;

        if (
          mounted.current &&
          activeIdRef.current === id &&
          generation === threadGeneration.current
        ) {
          setLoadingThread(false);

          if (reloadRequested.current) {
            reloadRequested.current = false;
            void loadThread(id);
          }
        }
      }
    },
    [notifyError, setConversations],
  );

  const threadVisible = useThreadVisible(conversationOpen);

  const activeConversation =
    thread?.conversation.id === activeId
      ? thread.conversation
      : conversations.find((item) => item.id === activeId);

  const guestThread = activeConversation?.customerId === null;
  const pollingVisibility = guestThread || threadVisible;
  pollingState.current = { guest: guestThread, visible: threadVisible };
  useRealtimeThread({
    id: activeId,
    enabled:
      threadVisible &&
      thread?.conversation.id === activeId &&
      !!thread?.conversation.customerId,
    admin: true,
    onRejoin: () => {
      if (activeId) void loadThread(activeId);
    },
    onMessage: (message) => {
      localMessages.current.add(message.id);
      setThread((current) =>
        current?.conversation.id === activeId
          ? addSentMessages(current, [message])
          : current,
      );
    },
  });

  useEffect(() => {
    olderRequest.current++;
    olderPending.current = false;
    setLoadingOlder(false);
    setOlderError("");

    if (!activeId) {
      setThread(null);

      return;
    }

    setThread((current) =>
      current?.conversation.id === activeId ? current : null,
    );
    let stopPolling: () => void;

    if (guestThread) {
      void loadThread(activeId);

      const timer = window.setInterval(() => void loadThread(activeId), 5000);

      stopPolling = () => window.clearInterval(timer);
    } else {
      stopPolling = startVisiblePolling(
        () => void loadThread(activeId),
        pollingVisibility,
      );
    }

    return () => {
      threadGeneration.current++;
      reloadRequested.current = false;
      olderRequest.current++;
      stopPolling();
    };
  }, [activeId, loadThread, pollingVisibility, guestThread]);

  useEffect(() => {
    if (activeId || conversations.length === 0) return;

    if (window.matchMedia("(min-width: 761px)").matches)
      setActiveId(conversations[0].id);
  }, [activeId, conversations]);

  const loadOlder = async () => {
    if (!activeId || !thread?.nextCursor || olderPending.current) return;

    const id = activeId;
    const cursor = thread.nextCursor;
    const request = ++olderRequest.current;
    olderPending.current = true;
    setLoadingOlder(true);
    setOlderError("");

    try {
      const older = await getAdminConversation(id, cursor);

      if (
        !mounted.current ||
        request !== olderRequest.current ||
        activeIdRef.current !== id
      )
        return;

      assertCursorMoved(older.nextCursor, cursor);
      older.messages.forEach((message) =>
        localMessages.current.delete(message.id),
      );
      setThread((current) =>
        current?.conversation.id === id && current.nextCursor === cursor
          ? prependOlder(current, older)
          : current,
      );
    } catch (cause) {
      if (mounted.current && request === olderRequest.current)
        setOlderError(notifyError(cause, "Unable to load older messages."));
    } finally {
      if (mounted.current && request === olderRequest.current) {
        olderPending.current = false;
        setLoadingOlder(false);
      }
    }
  };

  const send = async (
    body: string,
    files: File[],
    requestId: string,
    answeredCustomerMessageId?: string,
  ) => {
    if (!activeId) return;

    const conversationId = activeId;
    const result = await sendAdminMessage(
      conversationId,
      body,
      requestId,
      files,
      answeredCustomerMessageId,
    );
    localMessages.current.add(result.message.id);
    setThread((current) =>
      current?.conversation.id === conversationId
        ? addSentMessages(current, [result.message])
        : current,
    );
    void inbox.refresh();
  };

  return (
    <div className="admin-messages">
      <MessagesWorkspace
        viewerRole="admin"
        conversations={conversations}
        activeConversation={thread?.conversation}
        conversationFeed={{
          hasMore: !!inbox.nextCursor,
          pending: inbox.loadingMore,
          error: inbox.moreError,
          onLoadMore: () => void inbox.loadMore(),
        }}
        activeId={activeId}
        onSelect={(id) => {
          if (requestedConversation) {
            routeConversation.current = null;
            navigateWorkspace("/app/messages", true);
          }

          setHistoryNotice("");
          setActiveId(id);
          setConversationOpen(true);
        }}
        messages={thread?.messages ?? []}
        hasOlder={!!thread?.nextCursor}
        loadingOlder={loadingOlder}
        olderError={olderError}
        onLoadOlder={() => void loadOlder()}
        historyNotice={historyNotice}
        loading={
          (inbox.loading && !conversations.length) ||
          loadingThread ||
          (!!activeId && thread?.conversation.id !== activeId)
        }
        error={inbox.error || threadError}
        onRetry={() => {
          void inbox.refresh();

          if (activeId) void loadThread(activeId);
        }}
        sendDisabled={thread?.conversation.id !== activeId || !!threadError}
        onSend={send}
        onBack={() => {
          if (requestedConversation) navigateWorkspace("/app/messages", true);

          setConversationOpen(false);
          setActiveId(null);
          setThread(null);
        }}
        conversationOpen={conversationOpen}
        listEmpty={{
          title: "No conversations yet",
          body: "Customer conversations will appear here when they are created.",
        }}
        threadEmpty={{
          title: "No messages yet",
          body: "Messages will appear here when the customer or team writes.",
        }}
      />
    </div>
  );
}
