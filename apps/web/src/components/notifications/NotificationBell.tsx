import {
  type Ref,
  useImperativeHandle,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { createClient } from "@supabase/supabase-js";
import {
  Badge,
  Button,
  Drawer,
  Icon,
  type IconName,
} from "@event-management/ui";
import {
  NOTIFICATIONS_CHANGED,
  notificationsChangedSchema,
  type Notification,
  type NotificationPage,
} from "@event-management/contracts/notifications";
import type { BookingStatus } from "@event-management/contracts/booking-requests";
import {
  getNotifications,
  getNotificationRealtimeToken,
  markNotificationRead,
} from "../../lib/data/notifications/notifications";
import { ApiError } from "../../lib/http/request";
import { config } from "../../env";
import {
  customerBookingRequestPath,
  customerConversationPath,
  navigateWorkspace,
} from "../../lib/navigation/workspace-navigation";
import { createArrivalTracker } from "../../lib/services/notifications/arrivals";
import {
  isPermanentTokenFailure,
  realtimeRefreshDelay,
} from "../../lib/services/messages/realtime-event";
import {
  organizerBillingHref,
  organizerBookingHref,
  organizerChangeRequestsHref,
  organizerWorkspaceHref,
} from "../../lib/navigation/salikha-routes";
import { adminBookingRequestPath } from "../app/routes";
import { bookingDate } from "../booking-requests/BookingRequestDisplay";

const statusTitles: Record<BookingStatus, string> = {
  under_review: "Booking request under review",
  needs_details: "More booking details requested",
  accepted: "Booking request accepted for processing",
  declined: "Booking request declined",
  cancelled: "Booking request cancelled",
};

const eventDayTitles = {
  venue_change: "Venue change approved",
  service_change: "Service change approved",
  edit_day: "Event day change approved",
  confirmed: "Event day confirmed",
  moved: "Event day moved",
  postponed: "Event day postponed",
  cancelled: "Event day cancelled",
};

const quotationResponseTitles = {
  accepted: "Quotation accepted",
  changes_requested: "Quotation changes requested",
  declined: "Quotation declined",
  withdrawn: "Quotation acceptance withdrawn",
};

type NotificationPresentation = {
  title: string;
  details?: string;
  icon: IconName;
  action: string;
  path: string;
};

export function notificationPresentation(
  content: Notification,
  canManage = true,
): NotificationPresentation {
  const booking = "booking" in content ? content.booking : undefined;
  const eventType = booking?.eventType.trim();
  const requestedDate = booking?.preferredDate
    ? bookingDate(booking.preferredDate)
    : undefined;
  const eventDetails = [eventType, requestedDate].filter(Boolean);

  switch (content.type) {
    case "payment_received":
    case "payment_sent": {
      const needsReview =
        content.type === "payment_received" &&
        content.payload.needsReview === true;

      return {
        title: needsReview
          ? "Payment needs review"
          : content.type === "payment_received"
            ? "Payment received"
            : "Payment sent",
        details: [
          eventType,
          new Intl.NumberFormat("en-PH", {
            style: "currency",
            currency: content.payload.currency,
          }).format(content.payload.amountMinor / 100),
          needsReview && "Venue no longer available",
        ]
          .filter(Boolean)
          .join(" · "),
        icon: "clipboard",
        action: "View booking",
        path:
          content.type === "payment_received"
            ? organizerBookingHref(
                organizerWorkspaceHref(content.payload.organizerId),
                content.payload.bookingRequestId,
              )
            : customerBookingRequestPath(content.payload.bookingRequestId),
      };
    }

    case "booking_request_created":
      return {
        title: content.payload.organizerId
          ? "New inquiry"
          : "New booking request",
        details: eventDetails.join(" · "),
        icon: "calendar",
        action: content.payload.organizerId ? "View inquiry" : "View request",
        path: content.payload.organizerId
          ? organizerBookingHref(
              organizerWorkspaceHref(content.payload.organizerId),
              content.payload.bookingRequestId,
            )
          : adminBookingRequestPath(content.payload.bookingRequestId),
      };
    case "subscription_reminder": {
      const { kind, expiresAt, graceEndsAt, organizerId } = content.payload;

      const onDate = (value: string) =>
        new Date(value).toLocaleDateString(undefined, {
          month: "short",
          day: "numeric",
          year: "numeric",
          timeZone: "Asia/Manila",
        });

      const ending = kind === "week" || kind === "day";

      return {
        title: {
          week: "Your subscription ends soon",
          day: "Your subscription ends within 24 hours",
          expired: "Your subscription ended",
          grace_ending: "Your workspace becomes read only soon",
        }[kind],
        details: ending
          ? `Ends ${onDate(expiresAt)}, then messages only until ${onDate(graceEndsAt)}`
          : `Messages only until ${onDate(graceEndsAt)}, then read only`,
        icon: "alert",
        action: "Open Billing",
        path: organizerBillingHref(organizerId),
      };
    }
    case "booking_status_updated":
      return {
        title: statusTitles[content.payload.status],
        details: [...eventDetails, content.payload.reason]
          .filter(Boolean)
          .join(" · "),
        icon: "refresh",
        action: "View request",
        path: customerBookingRequestPath(content.payload.bookingRequestId),
      };
    case "quotation_sent":
      return {
        title:
          content.payload.version > 1
            ? "Your quotation was updated"
            : "Your quotation is ready",
        details: [...eventDetails, `Version ${content.payload.version}`].join(
          " · ",
        ),
        icon: "clipboard",
        action: "View quotation",
        path: customerConversationPath(
          content.payload.conversationId,
          content.payload,
        ),
      };
    case "event_day_updated": {
      const { change, date, previousDate } = content.payload;
      const day = bookingDate(date);

      return {
        title: eventDayTitles[change],
        details: [
          eventType,
          previousDate ? `${bookingDate(previousDate)} to ${day}` : day,
        ]
          .filter(Boolean)
          .join(" · "),
        icon: "calendar",
        action: "View booking",
        path: customerBookingRequestPath(content.payload.bookingRequestId),
      };
    }
    case "event_day_declined":
      return {
        title: "Event day declined",
        details: [
          eventType,
          bookingDate(content.payload.date),
          content.payload.reason,
        ]
          .filter(Boolean)
          .join(" · "),
        icon: "calendar",
        action: "View booking",
        path: customerBookingRequestPath(content.payload.bookingRequestId),
      };
    case "booking_confirmed":
      return {
        title: "Booking confirmed",
        details: [eventType, ...content.payload.dates.map(bookingDate)]
          .filter(Boolean)
          .join(" · "),
        icon: "calendar",
        action: "View booking",
        path: customerBookingRequestPath(content.payload.bookingRequestId),
      };
    case "consultation_updated":
      return {
        title: `Consultation ${content.payload.change}`,
        details: [
          content.payload.kind === "call" ? "Video call" : "Site visit",
          bookingDate(content.payload.date),
        ].join(" · "),
        icon: "clock",
        action: "View booking",
        path: customerBookingRequestPath(content.payload.bookingRequestId),
      };
    case "day_change_declined":
      return {
        title: {
          cancel: "Cancellation request declined",
          reschedule: "Date change request declined",
          venue_change: "Venue change request declined",
          service_change: "Service change request declined",
          edit_day: "Event day change request declined",
        }[content.payload.kind],
        details: [
          eventType,
          bookingDate(content.payload.date),
          content.payload.reason,
        ]
          .filter(Boolean)
          .join(" · "),
        icon: "calendar",
        action: "View booking",
        path: customerBookingRequestPath(content.payload.bookingRequestId),
      };
    case "day_change_requested":
      return {
        title: {
          cancel: "Event day cancellation requested",
          reschedule: "Event day move requested",
          venue_change: "Venue change requested",
          service_change: "Service change requested",
          edit_day: "Event day change requested",
        }[content.payload.kind],
        details: [
          eventType,
          bookingDate(content.payload.date),
          !canManage && "Renew to respond",
        ]
          .filter(Boolean)
          .join(" · "),
        icon: "calendar",
        action: "Review request",
        path: organizerChangeRequestsHref(
          organizerWorkspaceHref(content.payload.organizerId),
        ),
      };
    case "booking_cancelled_by_customer":
      return {
        title: "Booking cancelled by customer",
        details: eventType,
        icon: "alert",
        action: "View booking",
        path: organizerBookingHref(
          organizerWorkspaceHref(content.payload.organizerId),
          content.payload.bookingRequestId,
        ),
      };
    case "quotation_responded":
      return {
        title: quotationResponseTitles[content.payload.response],
        details: [eventType, !canManage && "Renew to respond"]
          .filter(Boolean)
          .join(" · "),
        icon: "clipboard",
        action: "View booking",
        path: organizerBookingHref(
          organizerWorkspaceHref(content.payload.organizerId),
          content.payload.bookingRequestId,
        ),
      };
    default: {
      const exhaustive: never = content;

      return exhaustive;
    }
  }
}

function groupByLocalDay(items: Notification[]) {
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const todayKey = today.toDateString();
  const yesterdayKey = yesterday.toDateString();
  const groups = new Map<string, { label: string; items: Notification[] }>();

  for (const item of items) {
    const date = new Date(item.createdAt);
    const key = date.toDateString();
    const group = groups.get(key);

    if (group) {
      group.items.push(item);
      continue;
    }

    const label =
      key === todayKey
        ? "Today"
        : key === yesterdayKey
          ? "Yesterday"
          : date.toLocaleDateString(undefined, {
              weekday: "long",
              month: "short",
              day: "numeric",
              year:
                date.getFullYear() === today.getFullYear()
                  ? undefined
                  : "numeric",
            });
    groups.set(key, { label, items: [item] });
  }

  return groups;
}

const timeFormat = new Intl.DateTimeFormat(undefined, {
  hour: "numeric",
  minute: "2-digit",
});

function NotificationSummary({
  content,
  unread,
}: {
  content: NotificationPresentation;
  unread: boolean;
}) {
  return (
    <>
      <span className="notification-type-icon" aria-hidden="true">
        <Icon name={content.icon} />
      </span>
      <span className="notification-summary">
        <span
          className={
            unread ? "notification-title is-unread" : "notification-title"
          }
        >
          {content.title}
        </span>
        {content.details && (
          <span className="notification-details">{content.details}</span>
        )}
      </span>
    </>
  );
}

export type NotificationControls = { open: () => void; refresh: () => void };

export function NotificationBell({
  ref,
  onLatest,
  profileId,
  organizerId,
  canManage = true,
}: {
  ref?: Ref<NotificationControls>;
  onLatest?: (page: NotificationPage | null) => void;
  profileId: string;
  organizerId?: string;
  canManage?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Notification[]>([]);
  const [unread, setUnread] = useState(0);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState<{
    id: string;
    message: string;
  } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [arrival, setArrival] = useState<Notification | null>(null);
  const [announcement, setAnnouncement] = useState<Notification | null>(null);
  const arrivalRef = useRef<Notification | null>(null);
  const tracker = useRef(createArrivalTracker());
  const triggerRef = useRef<HTMLButtonElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const drawerOpen = useRef(false);
  const pagesLoaded = useRef(1);
  const fetching = useRef(false);
  const refreshQueued = useRef(false);
  const mounted = useRef(true);

  const load = useCallback(
    async (next?: string) => {
      if (fetching.current) {
        if (!next) refreshQueued.current = true;

        return;
      }

      const notificationDetails = {
        includeQuotationDetails: !organizerId,
        organizerId,
      };
      fetching.current = true;
      setLoading(true);

      try {
        let start = next;

        do {
          refreshQueued.current = false;

          try {
            const updateList = !!start || drawerOpen.current;
            let page = await getNotifications(start, notificationDetails);

            if (!mounted.current) return;

            if (!start) onLatest?.(page);

            const newArrival = tracker.current.observe(
              page.notifications,
              !start,
            );

            if (newArrival) {
              arrivalRef.current = newArrival;
              setArrival(newArrival);
              setAnnouncement(newArrival);
            }

            const rows = updateList ? [...page.notifications] : [];

            // Re-read the visible window so new first-page entries cannot create
            // gaps, and read-state changes also reach notifications on older pages.
            for (
              let index = 1;
              !start &&
              updateList &&
              index < pagesLoaded.current &&
              page.nextCursor &&
              drawerOpen.current &&
              mounted.current;
              index++
            ) {
              page = await getNotifications(
                page.nextCursor,
                notificationDetails,
              );

              if (!mounted.current) return;

              tracker.current.observe(page.notifications, false);
              rows.push(...page.notifications);
            }

            if (!mounted.current) return;

            const append = !!start;

            if (append) pagesLoaded.current++;

            if (updateList && (append || drawerOpen.current)) {
              setItems((current) => (append ? [...current, ...rows] : rows));
              setCursor(page.nextCursor);
            }

            setUnread(page.unreadCount);
            setError("");
          } catch {
            if (mounted.current && !start) onLatest?.(null);

            if (mounted.current) setError("Unable to load notifications.");
          }

          start = undefined;
        } while (mounted.current && refreshQueued.current);
      } finally {
        fetching.current = false;

        if (mounted.current) setLoading(false);
      }
    },
    [organizerId, onLatest],
  );

  useEffect(() => {
    mounted.current = true;
    void load();

    const focus = () => {
      if (document.visibilityState === "visible") void load();
    };

    window.addEventListener("focus", focus);
    document.addEventListener("visibilitychange", focus);
    const poll = window.setInterval(focus, 30_000);

    return () => {
      mounted.current = false;
      window.removeEventListener("focus", focus);
      document.removeEventListener("visibilitychange", focus);
      window.clearInterval(poll);
    };
  }, [load, profileId]);
  useEffect(() => {
    if (!config.PUBLIC_SUPABASE_URL || !config.PUBLIC_SUPABASE_PUBLISHABLE_KEY)
      return;

    let client: ReturnType<typeof createClient>;
    let accessToken: string | null = null;

    try {
      client = createClient(
        config.PUBLIC_SUPABASE_URL,
        config.PUBLIC_SUPABASE_PUBLISHABLE_KEY,
        {
          accessToken: async () => accessToken,
        },
      );
    } catch {
      return;
    }

    let stopped = false,
      connecting = false;
    let channel: ReturnType<typeof client.channel> | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let previousExpiry: number | undefined;

    const reconnect = async () => {
      if (stopped || connecting) return;

      connecting = true;

      if (timer) clearTimeout(timer);

      try {
        if (channel) {
          const old = channel;
          channel = undefined;
          await client.removeChannel(old);
        }

        const credentials = await getNotificationRealtimeToken();

        if (stopped) return;

        const expiry = Date.parse(credentials.expiresAt);

        if (!Number.isFinite(expiry) || expiry <= Date.now())
          throw new Error("Expired token");

        accessToken = credentials.token;
        await client.realtime.setAuth(accessToken);

        if (stopped) return;

        const subscription = client.channel(`notifications:${profileId}`, {
          config: { private: true },
        });
        channel = subscription;
        subscription
          .on("broadcast", { event: NOTIFICATIONS_CHANGED }, ({ payload }) => {
            const canonical =
              payload && typeof payload === "object" && !Array.isArray(payload)
                ? Object.fromEntries(
                    Object.entries(payload).filter(([key]) => key !== "id"),
                  )
                : payload;

            if (
              !stopped &&
              channel === subscription &&
              notificationsChangedSchema.safeParse(canonical).success
            )
              void load();
          })
          .subscribe((status) => {
            if (stopped || channel !== subscription) return;

            if (status === "SUBSCRIBED") void load();
            else if (["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"].includes(status))
              schedule(10_000);
          });
        const delay = realtimeRefreshDelay(expiry, Date.now(), previousExpiry);
        previousExpiry = expiry;

        if (delay !== null) schedule(delay);
      } catch (cause) {
        if (
          cause instanceof ApiError &&
          isPermanentTokenFailure(cause.status)
        ) {
          if (cause.status === 401 && !stopped)
            window.dispatchEvent(new Event("clemora:session-check"));
        } else schedule(10_000);
      } finally {
        connecting = false;
      }
    };

    const schedule = (delay: number) => {
      if (!stopped) {
        if (timer) clearTimeout(timer);

        timer = setTimeout(() => void reconnect(), delay);
      }
    };

    void reconnect();

    return () => {
      stopped = true;

      if (timer) clearTimeout(timer);

      if (channel) void client.removeChannel(channel);

      void client.removeAllChannels();
    };
  }, [profileId, load]);

  const setDrawerOpen = (value: boolean) => {
    drawerOpen.current = value;
    setOpen(value);
  };

  const showNotifications = () => {
    setActionError(null);
    arrivalRef.current = null;
    setArrival(null);
    setDrawerOpen(true);
    void load();
  };

  useImperativeHandle(ref, () => ({
    open: showNotifications,
    refresh: () => void load(),
  }));

  const select = async (item: Notification) => {
    setBusy(item.id);
    setActionError(null);

    try {
      if (!item.readAt) await markNotificationRead(item.id);

      if (!mounted.current) return;

      if (arrivalRef.current?.id === item.id) {
        if (cardRef.current?.contains(document.activeElement))
          triggerRef.current?.focus();

        arrivalRef.current = null;
        setArrival(null);
      }

      setDrawerOpen(false);
      navigateWorkspace(notificationPresentation(item, canManage).path);
      void load();
    } catch {
      if (mounted.current)
        setActionError({
          id: item.id,
          message:
            "Unable to mark this notification as read. Select it again to retry.",
        });
    } finally {
      if (mounted.current) setBusy(null);
    }
  };

  const arrivalContent = arrival
    ? notificationPresentation(arrival, canManage)
    : null;
  const announcementContent = announcement
    ? notificationPresentation(announcement, canManage)
    : null;

  return (
    <div className="notification-bell">
      <Button
        ref={triggerRef}
        variant="plain"
        className="notification-trigger"
        aria-label={`Notifications${unread ? `, ${unread} unread` : ""}`}
        onClick={showNotifications}
      >
        <Icon name="bell" />
        {unread > 0 && (
          <Badge tone="accent" variant="counter" aria-hidden="true">
            {unread}
          </Badge>
        )}
      </Button>
      <span
        className="notification-announcement"
        role="status"
        aria-atomic="true"
      >
        {announcement && announcementContent && (
          <span key={announcement.id}>
            New notification. {announcementContent.title}.
            {announcementContent.details && ` ${announcementContent.details}`}
          </span>
        )}
      </span>
      {arrival && arrivalContent && !open && (
        <div className="notification-arrival" ref={cardRef}>
          <div className="notification-arrival-heading">
            <NotificationSummary content={arrivalContent} unread />
            <Button
              variant="plain"
              className="notification-arrival-dismiss"
              aria-label="Dismiss notification"
              onClick={() => {
                if (cardRef.current?.contains(document.activeElement))
                  triggerRef.current?.focus();

                arrivalRef.current = null;
                setArrival(null);
                setActionError(null);
              }}
            >
              <Icon name="close" />
            </Button>
          </div>
          {actionError?.id === arrival.id && (
            <p role="alert">{actionError.message}</p>
          )}
          <Button
            variant="secondary"
            size="small"
            className="notification-arrival-action"
            disabled={!!busy}
            onClick={() => void select(arrival)}
          >
            {arrivalContent.action}
          </Button>
        </div>
      )}
      {open && (
        <Drawer
          title="Notifications"
          className="notification-drawer"
          onClose={() => setDrawerOpen(false)}
        >
          {error && (
            <p role="alert">
              {error}{" "}
              <Button variant="link" onClick={() => void load()}>
                Retry
              </Button>
            </p>
          )}
          {actionError && <p role="alert">{actionError.message}</p>}
          {loading && !items.length && (
            <p role="status">Loading notifications…</p>
          )}
          {!loading && !error && !items.length && <p>No notifications yet.</p>}
          {Array.from(groupByLocalDay(items), ([day, group]) => (
            <div className="notification-day" key={day}>
              <h3>{group.label}</h3>
              <ul className="notification-list">
                {group.items.map((item) => (
                  <li key={item.id}>
                    <Button
                      variant="plain"
                      className="notification-item"
                      disabled={!!busy}
                      onClick={() => void select(item)}
                    >
                      <NotificationSummary
                        content={notificationPresentation(item, canManage)}
                        unread={!item.readAt}
                      />
                      <span className="notification-item-meta">
                        <time dateTime={item.createdAt}>
                          {timeFormat.format(new Date(item.createdAt))}
                        </time>
                        <span className="notification-sr-only">
                          {item.readAt ? "Read" : "Unread"}
                        </span>
                        <span
                          className="notification-unread-indicator"
                          data-unread={item.readAt === null}
                          aria-hidden="true"
                        />
                      </span>
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          {cursor && (
            <Button
              variant="secondary"
              className="notification-more"
              pending={loading}
              onClick={() => void load(cursor)}
            >
              Load more
            </Button>
          )}
        </Drawer>
      )}
    </div>
  );
}
