import { calendarDateInTimeZone } from "@event-management/contracts/calendar-date";
import { inquiryTerminalState } from "@event-management/contracts/booking-requests";
import type { BookingQuotation } from "@event-management/contracts/quotations";
import type { NotificationPage } from "@event-management/contracts/notifications";
import {
  getMyBookingRequest,
  getMyBookingRequests,
  type BookingRequest,
  type BookingEventDay,
} from "../../data/booking-requests/requests";
import { getMyConversations } from "../../data/messages/conversations";
import { getNotifications } from "../../data/notifications/notifications";
import { getQuotation, getQuotations } from "../../data/quotations/quotations";
import { ApiError } from "../../http/request";
import {
  customerBookingRequestPath,
  customerConversationPath,
} from "../../navigation/workspace-navigation";
import {
  currentCustomerEventDays,
  customerEventPosition,
} from "../booking-requests/customer-event-timeline";
import { formatQuotationMoney } from "../../utils/formatting/money";
import { formatEnPhDateTime } from "../../utils/formatting/dates";

type Action =
  | { kind: "start"; label: string }
  | { kind: "navigate"; label: string; path: string }
  | { kind: "quotation"; label: string; path: string; notificationId?: string };

export type CustomerHomeStep = {
  mode:
    | "new"
    | "history"
    | "pending"
    | "details"
    | "quote"
    | "confirmed"
    | "changed";
  booking?: BookingRequest;
  day?: BookingEventDay;
  title: string;
  description: string;
  note?: string;
  expiresAt?: string | null;
  action: Action;
  secondary?: Action;
};

const link = (label: string, path: string): Action => ({
  kind: "navigate",
  label,
  path,
});

const requestLink = (booking: BookingRequest) =>
  link("View request", customerBookingRequestPath(booking.id));

const organizer = (booking: BookingRequest) =>
  booking.organizerName?.trim() || "Your organizer";

function active(booking: BookingRequest) {
  const { group } = customerEventPosition(booking);

  return group !== "closed" && group !== "past";
}

async function latestOpenRequest() {
  let page = await getMyBookingRequests();
  const hasHistory = page.bookingRequests.length > 0;

  for (;;) {
    const booking = page.bookingRequests.find(active);

    if (booking || !page.nextCursor) return { booking, hasHistory };

    page = await getMyBookingRequests(page.nextCursor);
  }
}

async function linkedChat(booking: BookingRequest) {
  const { conversations } = await getMyConversations(undefined, booking.id);

  return conversations.find((chat) => chat.bookingRequestId === booking.id);
}

function reviewable(quote: BookingQuotation, bookingId: string) {
  return (
    quote.bookingRequestId === bookingId &&
    quote.status === "sent" &&
    quote.canRespond &&
    quote.days.length > 0 &&
    (!quote.expiresAt || Date.parse(quote.expiresAt) > Date.now())
  );
}

function quoteStep(
  booking: BookingRequest,
  quote: BookingQuotation,
  conversationId: string,
  notificationId?: string,
): CustomerHomeStep {
  const first = quote.days[0];

  const day = booking.eventDays.find((day) => day.id === first.eventDayId);

  return {
    mode: "quote",
    booking,
    day,
    title: "Quotation ready",
    description: `${organizer(booking)} sent a quotation for ${formatQuotationMoney(quote.totalAmountMinor)}.`,
    note: quote.expiresAt
      ? `Review it by ${formatEnPhDateTime(new Date(quote.expiresAt), "Asia/Manila")} (Manila time).`
      : "Review the dates and prices before you respond.",
    expiresAt: quote.expiresAt,
    action: {
      kind: "quotation",
      label: "Review quotation",
      path: customerConversationPath(conversationId, { quotationId: quote.id }),
      notificationId,
    },
    secondary: link(
      "Message organizer",
      customerConversationPath(conversationId),
    ),
  };
}

async function unreadQuotation(
  latest: BookingRequest,
  firstPage?: NotificationPage,
) {
  let page = firstPage ?? (await getNotifications());
  let remaining = page.unreadCount;

  while (remaining > 0) {
    for (const item of page.notifications) {
      if (item.readAt) continue;

      remaining--;

      if (item.type !== "quotation_sent") continue;

      const { quotationId, conversationId, version, bookingRequestId } =
        item.payload;

      try {
        const { quotation } = await getQuotation(quotationId);

        if (
          quotation.id !== quotationId ||
          quotation.version !== version ||
          !reviewable(quotation, bookingRequestId)
        )
          continue;

        const booking =
          bookingRequestId === latest.id
            ? latest
            : (await getMyBookingRequest(bookingRequestId)).bookingRequest;

        if (booking.id === bookingRequestId && active(booking))
          return quoteStep(booking, quotation, conversationId, item.id);
      } catch (cause) {
        if (!(cause instanceof ApiError && cause.status === 404)) throw cause;
      }
    }

    if (!page.nextCursor || remaining <= 0) return;

    page = await getNotifications(page.nextCursor);
  }
}

async function eventStep(
  booking: BookingRequest,
  firstPage?: NotificationPage | null,
): Promise<CustomerHomeStep> {
  const position = customerEventPosition(booking);

  const day = currentCustomerEventDays(booking).find(
    (d) => d.date === position.date,
  );

  const confirmed = inquiryTerminalState(booking) === "confirmed";
  const needsDetails = !confirmed && booking.status === "needs_details";

  if (!needsDetails) {
    const quote =
      firstPage === null
        ? undefined
        : await unreadQuotation(booking, firstPage);

    if (quote) return quote;
  }

  // A conversation outage must not hide the request itself.
  const chat = await linkedChat(booking).catch(() => undefined);

  const message = chat
    ? link("Message organizer", customerConversationPath(chat.id))
    : undefined;
  const base = {
    booking,
    day,
    action: requestLink(booking),
    secondary: message,
  };

  if (needsDetails)
    return {
      ...base,
      mode: "details",
      title: chat ? "Reply needed" : "More details needed",
      description: `${organizer(booking)} needs a few more details.`,
      note: chat
        ? "Check your messages and reply to your organizer."
        : "Check your request for the details they need.",
      action: chat
        ? link("Reply to organizer", customerConversationPath(chat.id))
        : base.action,
      secondary: chat ? base.action : undefined,
    };

  // Reading a notification doesn't mean the customer has responded to its offer.
  if (chat && booking.salesMilestone === "quote_sent") {
    const { currentOffer } = await getQuotations(booking.id, false);

    if (currentOffer && reviewable(currentOffer, booking.id))
      return quoteStep(booking, currentOffer, chat.id);
  }

  if (confirmed && day) {
    const today = calendarDateInTimeZone(new Date(), booking.timeZone);
    const days = (Date.parse(day.date) - Date.parse(today)) / 86_400_000;
    const when =
      days === 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`;

    return {
      ...base,
      mode: "confirmed",
      title: "Booking confirmed",
      description: `Your ${position.dayCount > 1 ? "next event day" : "event"} is ${when}.`,
      note: `${organizer(booking)} confirmed your booking.`,
      action: link("View event", customerBookingRequestPath(booking.id)),
    };
  }

  if (
    !day ||
    booking.eventDays.some(
      (d) => d.status === "scheduled" || d.status === "postponed",
    )
  )
    return {
      ...base,
      mode: "changed",
      title: "Check your schedule",
      description: "Your event dates aren’t all confirmed.",
      note: "Open your request to check the status of each date.",
    };

  return {
    ...base,
    mode: "pending",
    title:
      position.dayCount > 1
        ? "Dates not yet confirmed"
        : "Date not yet confirmed",
    description:
      booking.status === "accepted"
        ? `${organizer(booking)} is processing your request.`
        : `${organizer(booking)} is reviewing your request.`,
    note: chat?.unreadCount
      ? "You have a new message about this request."
      : "We’ll let you know when the status changes.",
  };
}

export async function loadCustomerHomeStep(
  firstPage?: NotificationPage | null,
): Promise<CustomerHomeStep> {
  const { booking, hasHistory } = await latestOpenRequest();

  if (booking) return eventStep(booking, firstPage);

  if (hasHistory)
    return {
      mode: "history",
      title: "Past requests",
      description: "Your previous requests are in My events.",
      note: "Review them or start planning another event.",
      action: link("View past requests", "/app/events"),
      secondary: link("Plan an event", "/app/catalogs"),
    };

  return {
    mode: "new",
    title: "What are you celebrating?",
    description: "Find a package, venue or organizer for your event.",
    note: "Still deciding? Start with a conversation.",
    action: link("Explore catalogs", "/app/catalogs"),
    secondary: { kind: "start", label: "Start planning" },
  };
}
