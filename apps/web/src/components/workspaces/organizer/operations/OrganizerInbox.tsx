import { useCallback, useEffect, useState } from "react";
import {
  ActionLink,
  Button,
  NotificationProvider,
  Select,
} from "@event-management/ui";
import type { ChatThread } from "../../../../lib/data/messages/conversations";
import {
  getOrganizerConversation,
  getOrganizerInbox,
  sendOrganizerReply,
  type OrganizerInboxMembership,
} from "../../../../lib/data/messages/organizer-inbox";
import { endSession } from "../../../../lib/data/auth/session";
import { organizerInboxHref } from "../../../../lib/navigation/salikha-routes";
import { useConversationList } from "../../../../lib/services/messages/use-conversation-list";
import { conversationLoadError } from "../../../../lib/services/messages/load-error";
import {
  addSentMessages,
  mergeThread,
  prependOlder,
} from "../../../../lib/services/messages/merge-thread";
import { MessagesWorkspace } from "../../../messages/MessagesWorkspace";

function OrganizerThreads({
  organizer,
  conversationId,
}: {
  organizer: OrganizerInboxMembership;
  conversationId: string | null;
}) {
  const [activeId, setActiveId] = useState(conversationId);
  const [thread, setThread] = useState<ChatThread | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderError, setOlderError] = useState("");
  const current = thread?.conversation.id === activeId ? thread : null;

  const load = useCallback(
    (cursor?: string) => getOrganizerInbox(organizer.slug, cursor),
    [organizer.slug],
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
        const next = await getOrganizerConversation(organizer.slug, id);

        if (!currentRequest) return;

        setError("");
        setThread((previous) =>
          previous?.conversation.id === id ? mergeThread(previous, next) : next,
        );
      } catch (cause) {
        if (currentRequest)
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
  }, [activeId, organizer.slug, revision]);

  function select(id: string | null) {
    setActiveId(id);
    setError("");
    history.pushState(null, "", organizerInboxHref(organizer.slug, id));
  }

  async function loadOlder() {
    if (!current?.nextCursor || loadingOlder) return;

    const { id } = current.conversation;
    const cursor = current.nextCursor;
    setLoadingOlder(true);
    setOlderError("");

    try {
      const older = await getOrganizerConversation(organizer.slug, id, cursor);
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
      sendDisabled={!current || !!error}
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

        const { message } = await sendOrganizerReply(
          organizer.slug,
          activeId,
          body,
          requestId,
        );
        setThread((value) =>
          value?.conversation.id === activeId
            ? addSentMessages(value, [message])
            : value,
        );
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
}: {
  organizers: OrganizerInboxMembership[];
  organizer?: OrganizerInboxMembership;
  conversationId: string | null;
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
                  value={organizer?.slug}
                  onChange={(event) =>
                    location.assign(
                      organizerInboxHref(event.currentTarget.value),
                    )
                  }
                >
                  {organizers.map(({ id, slug, name }) => (
                    <option key={id} value={slug}>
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
