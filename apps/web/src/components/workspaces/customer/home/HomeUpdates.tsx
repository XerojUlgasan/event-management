import { useEffect, useState, useRef, type RefObject } from "react";
import { Button, Dialog, Icon, type IconName } from "@event-management/ui";
import type { NotificationPage } from "@event-management/contracts/notifications";
import {
  getMyConversations,
  type ChatConversation,
} from "../../../../lib/data/messages/conversations";
import { markNotificationRead } from "../../../../lib/data/notifications/notifications";
import { customerConversationPath } from "../../../../lib/navigation/workspace-navigation";
import {
  formatEnPh,
  formatEnPhDateTime,
} from "../../../../lib/utils/formatting/dates";
import {
  notificationPresentation,
  type NotificationControls,
} from "../../../notifications/NotificationBell";

type Update = {
  id: string;
  title: string;
  details?: string;
  icon: IconName;
  path: string;
  unread: boolean;
  readId?: string;
  at: string;
  tone: "mint" | "gold" | "sand";
};

function recentUpdates(
  page: NotificationPage | null | undefined,
  chats: ChatConversation[],
) {
  const rows: Update[] = [];
  const quotes = new Set<string>();

  for (const item of page?.notifications ?? []) {
    const content = notificationPresentation(item);

    // A customer can also manage a business. Only show customer destinations here.
    if (
      !content.path.startsWith("/app/events?") &&
      !content.path.startsWith("/app/messages?")
    )
      continue;

    if (item.type === "quotation_sent") quotes.add(item.payload.quotationId);

    const status =
      item.type === "booking_status_updated" ? item.payload.status : null;
    const headline =
      status === "accepted"
        ? "Request in progress"
        : status === "under_review"
          ? "Request under review"
          : status === "needs_details"
            ? "More details needed"
            : content.title;
    rows.push({
      ...content,
      title: headline,
      icon:
        status === "accepted"
          ? "clock"
          : status === "under_review"
            ? "calendar"
            : content.icon,
      id: item.id,
      at: item.createdAt,
      unread: !item.readAt,
      readId: item.readAt ? undefined : item.id,
      tone:
        item.type === "quotation_sent" || item.type === "booking_status_updated"
          ? "gold"
          : item.type === "booking_confirmed"
            ? "mint"
            : "sand",
    });
  }

  for (const chat of chats) {
    const msg = chat.lastMessage;

    if (!msg || (msg.quotationId && quotes.has(msg.quotationId))) continue;

    const summary =
      msg.body.trim() ||
      (msg.images?.length
        ? "Image"
        : msg.quotationId
          ? "Quotation"
          : "Shared event details");
    rows.push({
      id: chat.id,
      icon: "message",
      title: chat.organizerName || (chat.organizerId ? "Organizer" : "SALIKHA"),
      details: msg.senderRole === "customer" ? `You: ${summary}` : summary,
      at: msg.createdAt,
      unread: chat.unreadCount > 0,
      path: customerConversationPath(chat.id),
      tone: "mint",
    });
  }

  return rows.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

function when(at: string) {
  const date = new Date(at);
  const minutes = Math.floor((Date.now() - date.getTime()) / 60000);

  if (minutes < 1) return "Just now";

  if (minutes < 60) return `${minutes} min ago`;

  if (minutes < 1440) return `${Math.floor(minutes / 60)} hr ago`;

  return formatEnPh(date, {
    month: "short",
    day: "numeric",
    year:
      date.getFullYear() !== new Date().getFullYear() ? "numeric" : undefined,
  });
}

export function HomeUpdates({
  notifications,
  bell,
  navigate,
}: {
  notifications?: NotificationPage | null;
  bell: RefObject<NotificationControls | null>;
  navigate: (path: string) => void;
}) {
  const [chats, setChats] = useState<ChatConversation[]>([]);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [showAll, setShowAll] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;

    return () => {
      mounted.current = false;
    };
  }, []);
  const [reading, setReading] = useState<string>();
  const [error, setError] = useState("");
  useEffect(() => {
    if (notifications === undefined) return;

    let current = true;
    getMyConversations()
      .then(({ conversations }) => {
        if (current) {
          setChats(conversations);
          setFailed(false);
        }
      })
      .catch(() => {
        if (current) setFailed(true);
      });

    return () => {
      current = false;
    };
  }, [notifications, retry]);

  const rows = recentUpdates(notifications, chats);
  const unavailable = failed || notifications === null;

  if (!rows.length && !unavailable) return null;

  async function select(row: Update) {
    if (reading) return;

    setError("");

    if (row.readId) {
      setReading(row.id);

      try {
        await markNotificationRead(row.readId);
        bell.current?.refresh();
      } catch {
        setError("We couldn’t open this update. Please try again.");

        return;
      } finally {
        setReading(undefined);
      }
    }

    if (mounted.current) navigate(row.path);
  }

  const feed = (items: Update[]) => (
    <>
      {!!items.length && (
        <div className="home-feed">
          {items.map((row) => (
            <Button
              variant="plain"
              key={row.id}
              className="home-entry"
              onClick={() => void select(row)}
              disabled={!!reading}
              aria-busy={reading === row.id}
            >
              <span className={`home-pict home-${row.tone}`}>
                <Icon
                  name={reading === row.id ? "spinner" : row.icon}
                  size={20}
                />
              </span>
              <span className="home-entry-copy">
                <span className="home-line">
                  <strong>{row.title}</strong>
                  {row.unread && (
                    <span
                      role="img"
                      aria-label="Unread"
                      className="home-unread"
                    />
                  )}
                  <time
                    dateTime={row.at}
                    title={formatEnPhDateTime(new Date(row.at))}
                  >
                    {when(row.at)}
                  </time>
                </span>
                {row.details && (
                  <span className="home-summary">{row.details}</span>
                )}
              </span>
              <Icon name="chevron" size={16} />
            </Button>
          ))}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {unavailable && (
        <div role="alert">
          Some updates couldn’t load.{" "}
          <Button
            variant="link"
            onClick={() => {
              if (failed) setRetry((n) => n + 1);

              if (notifications === null) bell.current?.refresh();
            }}
          >
            Retry updates
          </Button>
        </div>
      )}
    </>
  );

  return (
    <section className="home-updates">
      <div className="home-section-title">
        <h2>Latest updates</h2>
        <Button variant="link" onClick={() => setShowAll(true)}>
          View all
          <Icon name="arrow" size={16} />
        </Button>
      </div>
      {feed(rows.slice(0, 3))}
      {showAll && (
        <Dialog
          title="All updates"
          onClose={() => setShowAll(false)}
          className="home-dialog"
          actions={
            <>
              <Button
                variant="secondary"
                onClick={() => navigate("/app/messages")}
              >
                All messages
              </Button>
              <Button
                onClick={() => {
                  setShowAll(false);
                  bell.current?.open();
                }}
              >
                All notifications
              </Button>
            </>
          }
        >
          {feed(rows)}
        </Dialog>
      )}
    </section>
  );
}
