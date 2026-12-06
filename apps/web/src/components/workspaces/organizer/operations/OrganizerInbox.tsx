import { useCallback, useEffect, useState } from "react";
import {
  ActionLink,
  Button,
  NotificationProvider,
  Select,
  useNotifications,
} from "@event-management/ui";
import type { ChatThread } from "../../../../lib/data/messages/conversations";
import { updateOrganizerConversationAi } from "../../../../lib/data/booking-requests/organizer-operations";
import {
  getOrganizerConversation,
  getOrganizerInbox,
  sendOrganizerReply,
  type OrganizerInboxMembership,
} from "../../../../lib/data/messages/organizer-inbox";
import { ApiError } from "../../../../lib/http/request";
import { endSession } from "../../../../lib/data/auth/session";
import { organizerInboxHref } from "../../../../lib/navigation/salikha-routes";
import { useConversationList } from "../../../../lib/services/messages/use-conversation-list";
import { conversationLoadError } from "../../../../lib/services/messages/load-error";
import {
  addSentMessages,
  mergeAiStateByVersion,
  mergeThread,
  prependOlder,
} from "../../../../lib/services/messages/merge-thread";
import { MessagesWorkspace } from "../../../messages/MessagesWorkspace";

function OrganizerThreads({
  organizer,
  conversationId,
  canToggleAi,
}: {
  organizer: OrganizerInboxMembership;
  conversationId: string | null;
  canToggleAi: boolean;
}) {
  const { notifyError } = useNotifications();
  const [activeId, setActiveId] = useState(conversationId);
  const [thread, setThread] = useState<ChatThread | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderError, setOlderError] = useState("");
  const [savingAiId, setSavingAiId] = useState<string | null>(null);
  const current = thread?.conversation.id === activeId ? thread : null;

  const load = useCallback(
    (cursor?: string) => getOrganizerInbox(organizer.id, cursor),
    [organizer.id],
  );

  const inbox = useConversationList(load);

  useEffect(() => {
    const restore = () =>
      setActiveId(new URLSearchParams(location.search).get("conversation"));

    window.addEventListener("popstate", restore);

    return () => window.removeEventListener("popstate", restore);
  }, []);

  useEffect(() => {
    if (!activeId) return;

    let currentRequest = true;
    let pending = false;
    setError("");
    setOlderError("");

    async function refresh(id: string) {
      if (pending) return;

      pending = true;

      try {
        const next = await getOrganizerConversation(organizer.id, id);

        if (!currentRequest) return;

        setError("");
        setThread((previous) =>
          previous?.conversation.id === id ? mergeThread(previous, next) : next,
        );
      } catch (cause) {
        if (!currentRequest) return;

        if (cause instanceof ApiError && [401, 403, 404].includes(cause.status))
          setThread(null);

        setError(
          conversationLoadError(cause, "Unable to open this conversation."),
        );
      } finally {
        pending = false;
      }
    }

    void refresh(activeId);

    const timer = window.setInterval(() => {
      if (!document.hidden) void refresh(activeId);
    }, 5000);

    return () => {
      currentRequest = false;
      window.clearInterval(timer);
    };
  }, [activeId, organizer.id, revision]);

  function select(id: string | null) {
    setActiveId(id);
    setError("");
    history.pushState(null, "", organizerInboxHref(organizer.id, id));
  }

  async function loadOlder() {
    if (!current?.nextCursor || loadingOlder) return;

    const { id } = current.conversation;
    const cursor = current.nextCursor;
    setLoadingOlder(true);
    setOlderError("");

    try {
      const older = await getOrganizerConversation(organizer.id, id, cursor);
      setThread((previous) =>
        previous?.conversation.id === id && previous.nextCursor === cursor
          ? prependOlder(previous, older)
          : previous,
      );
    } catch (cause) {
      setOlderError(
        conversationLoadError(cause, "Unable to load earlier messages."),
      );
    } finally {
      setLoadingOlder(false);
    }
  }

  async function toggleAi(id: string, enabled: boolean, version: number) {
    if (savingAiId) return;

    setSavingAiId(id);

    try {
      const aiState = await updateOrganizerConversationAi(
        organizer.id,
        id,
        enabled,
        version,
      );
      setThread((value) =>
        value?.conversation.id === id
          ? {
              ...value,
              conversation: {
                ...value.conversation,
                ...mergeAiStateByVersion(value.conversation, aiState),
              },
            }
          : value,
      );
    } catch (cause) {
      notifyError(cause, "Unable to change AI replies.");

      if (cause instanceof ApiError && cause.status === 409)
        setRevision((value) => value + 1);
    } finally {
      setSavingAiId(null);
    }
  }

  return (
    <MessagesWorkspace
      viewerRole="admin"
      organizerWorkspace={organizer}
      activeId={activeId}
      activeConversation={current?.conversation}
      conversations={inbox.conversations}
      messages={current?.messages ?? []}
      conversationFeed={{
        hasMore: !!inbox.nextCursor,
        pending: inbox.loadingMore,
        error: inbox.moreError,
        onLoadMore: () => void inbox.loadMore(),
      }}
      conversationOpen={!!activeId}
      loading={!!activeId && !current && !error}
      error={error || inbox.error || null}
      sendDisabled={!current || !!error || savingAiId === activeId}
      pendingAiToggle={savingAiId !== null}
      onToggleAi={
        canToggleAi && current?.conversation.sharedWithOrganizer
          ? toggleAi
          : undefined
      }
      onSelect={select}
      onBack={() => select(null)}
      onRetry={() => {
        void inbox.refresh();
        setRevision((value) => value + 1);
      }}
      hasOlder={!!current?.nextCursor}
      loadingOlder={loadingOlder}
      olderError={olderError}
      onLoadOlder={() => void loadOlder()}
      onSend={async (body, _files, requestId) => {
        if (!current || !activeId) return;

        const { message, ...aiState } = await sendOrganizerReply(
          organizer.id,
          activeId,
          body,
          requestId,
        );
        setThread((value) => {
          if (value?.conversation.id !== activeId) return value;

          const next = addSentMessages(value, [message]);

          return {
            ...next,
            conversation: {
              ...next.conversation,
              ...mergeAiStateByVersion(value.conversation, aiState),
            },
          };
        });
        void inbox.refresh();
      }}
      listEmpty={{
        title: inbox.loading ? "Loading conversations" : "No conversations yet",
        body: inbox.loading
          ? ""
          : "Inquiries from your storefront will appear here.",
      }}
      threadEmpty={{
        title: "Choose a conversation",
        body: "Open an inquiry to review its details and reply.",
      }}
    />
  );
}

export function OrganizerInbox({
  organizers,
  organizer,
  conversationId,
  canToggleAi,
}: {
  organizers: OrganizerInboxMembership[];
  organizer?: OrganizerInboxMembership;
  conversationId: string | null;
  canToggleAi: boolean;
}) {
  const [signOutError, setSignOutError] = useState("");

  return (
    <NotificationProvider>
      <main className="organizer-inbox">
        <header className="organizer-inbox-head">
          <div>
            <span>Organizer workspace</span>
            <h1>{organizer?.name ?? "Organizer inbox"}</h1>
          </div>
          <div className="organizer-inbox-actions">
            {organizers.length > 1 && (
              <label>
                <span className="sr-only">Switch organizer</span>
                <Select
                  value={organizer?.id}
                  onChange={(event) =>
                    location.assign(
                      organizerInboxHref(event.currentTarget.value),
                    )
                  }
                >
                  {organizers.map(({ id, name }) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </Select>
              </label>
            )}
            <ActionLink href="/app">Account home</ActionLink>
            <Button
              type="button"
              variant="plain"
              onClick={() => {
                void endSession().then(
                  () => location.assign("/login"),
                  () => setSignOutError("Unable to sign out. Try again."),
                );
              }}
            >
              Sign out
            </Button>
          </div>
          {signOutError && <p role="alert">{signOutError}</p>}
        </header>
        {organizer ? (
          <OrganizerThreads
            organizer={organizer}
            conversationId={conversationId}
            canToggleAi={canToggleAi}
          />
        ) : (
          <p className="organizer-inbox-empty">
            You don’t have an assigned organizer workspace.
          </p>
        )}
      </main>
    </NotificationProvider>
  );
}
