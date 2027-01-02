import * as messages from "@event-management/email";
import { notificationContentSchema } from "@event-management/contracts/notifications";
import { sql, type Kysely } from "kysely";
import { listBookingEventDaysData } from "../../data/booking-requests/list-booking-event-days.js";
import type { DB } from "../../db/types.js";
import { config } from "../../env.js";
import { subscriptionStatus } from "../../data/subscriptions/status.js";
import { bookingQuotationDto } from "../quotations/booking-quotation.js";
import {
  clockTime,
  eventDates,
  guestRange,
  longDate,
  money,
  monthDay,
  shortDate,
  shortDateAt,
  timeRange,
  weekdayDate,
  zoneLabel,
} from "./email-format.js";
import { isSubscriptionReminderDueData } from "../../data/subscriptions/reminders.js";

type StoredNotification = {
  type: string;
  payload: unknown;
  source_event_id: string;
  organizer_id: string;
  organizer_name: string;
};

function appUrl(path: string, params?: Record<string, string>) {
  const origin = config.WEB_ORIGIN?.split(",")[0]?.trim();

  if (!origin) throw new Error("WEB_ORIGIN is unavailable");

  const url = new URL(path, origin);
  url.search = new URLSearchParams(params).toString();

  return url.href;
}

function findBooking(db: Kysely<DB>, id: string) {
  return db
    .selectFrom("booking_requests")
    .select(["id", "contact_name", "event_type", "budget", "time_zone"])
    .where("id", "=", id)
    .executeTakeFirst();
}

function listDays(db: Kysely<DB>, bookingId: string) {
  return db
    .selectFrom("event_days")
    .select([sql<string>`event_date::text`.as("date"), "guest_count"])
    .where("booking_request_id", "=", bookingId)
    .where("status", "!=", "moved")
    .execute();
}

async function statusReason(db: Kysely<DB>, eventId: string) {
  const event = await db
    .selectFrom("booking_request_status_history")
    .select("reason")
    .where("id", "=", eventId)
    .executeTakeFirst();

  return event?.reason ?? null;
}

// Show what is still owed, so an applied payment is not billed twice.
function quotationDownPayment({
  currency,
  downPaymentMinor,
  payment,
}: NonNullable<Awaited<ReturnType<typeof bookingQuotationDto>>>) {
  const paidMinor = payment.appliedCreditMinor + payment.paidMinor;

  if (!paidMinor)
    return downPaymentMinor === null ? null : money(downPaymentMinor, currency);

  return `${money(payment.dueMinor, currency)} to pay (${money(paidMinor, currency)} already paid)`;
}

async function quotationFields(db: Kysely<DB>, id: string) {
  const quote = await bookingQuotationDto(db, id);

  return (
    quote && {
      quote,
      date: eventDates(quote.days.map(({ eventDate }) => eventDate)),
      total: money(quote.totalAmountMinor, quote.currency),
      version: String(quote.version),
    }
  );
}

/** Rebuild an email from its notification. Null means there is nothing to send. */
export async function buildNotificationEmail(
  db: Kysely<DB>,
  notification: StoredNotification,
) {
  const content = notificationContentSchema.parse({
    type: notification.type,
    payload: notification.payload,
  });

  if (content.type === "payment_received" || content.type === "payment_sent")
    return null;

  const organizerName = notification.organizer_name;
  const workspace = `/app/organizers/${notification.organizer_id}`;

  const toOrganizer = (email: ReturnType<typeof messages.renderEmail>) => ({
    ...email,
    audience: "organizer" as const,
    senderName: "SALIKHA",
  });

  const toCustomer = (email: ReturnType<typeof messages.renderEmail>) => ({
    ...email,
    audience: "customer" as const,
    senderName: `${organizerName} via SALIKHA`,
  });

  if (content.type === "subscription_reminder") {
    // A renewal, or the next reminder, makes a queued one out of date.
    const due = await isSubscriptionReminderDueData(
      db,
      notification.organizer_id,
      notification.source_event_id,
    );

    if (!due) return null;

    const { kind, expiresAt, graceEndsAt } = content.payload;

    return toOrganizer(
      messages.subscriptionReminder({
        organizerName,
        kind,
        expiresOn: shortDateAt(expiresAt, "Asia/Manila"),
        graceEndsOn: shortDateAt(graceEndsAt, "Asia/Manila"),
        url: appUrl(`${workspace}/billing`),
      }),
    );
  }

  const booking = await findBooking(db, content.payload.bookingRequestId);

  if (!booking) return null;

  const customer = {
    organizerName,
    // Greet by first name, but keep the full name after an initial such as "Ma."
    recipientName:
      /^[^\s.]{2,}(?=\s|$)/.exec(booking.contact_name?.trim() ?? "")?.[0] ??
      booking.contact_name,
    eventType: booking.event_type,
    url: appUrl("/app/events", { bookingRequest: booking.id }),
  };
  const organizer = {
    organizerName,
    customerName: booking.contact_name,
    eventType: booking.event_type,
    url: appUrl(`${workspace}/messages`, { inquiry: booking.id }),
  };

  const renewToRespond =
    content.type === "quotation_responded" ||
    content.type === "day_change_requested"
      ? (
          await db
            .selectFrom("organizer_subscriptions")
            .select(subscriptionStatus(sql.ref("expires_at")).as("status"))
            .where("organizer_id", "=", notification.organizer_id)
            .executeTakeFirst()
        )?.status !== "active"
      : false;

  switch (content.type) {
    case "booking_request_created": {
      const days = await listDays(db, booking.id);

      const dates = days.map(({ date }) => date).sort();

      return toOrganizer(
        messages.newBookingRequest({
          ...organizer,
          date: eventDates(dates),
          shortDate: dates[0] ? shortDate(dates[0]) : null,
          guests: guestRange(days.map(({ guest_count }) => guest_count)),
          budget: booking.budget,
        }),
      );
    }

    case "booking_status_updated": {
      const { status } = content.payload;

      if (status === "under_review") return null;

      const days = await listDays(db, booking.id);

      const input = {
        ...customer,
        date: eventDates(days.map(({ date }) => date)),
        reason:
          content.payload.reason ??
          (await statusReason(db, notification.source_event_id)),
      };

      const message = {
        needs_details: messages.bookingNeedsDetails,
        accepted: messages.bookingRequestAccepted,
        declined: messages.bookingRequestDeclined,
        cancelled: messages.bookingCancelledByOrganizer,
      }[status];

      return toCustomer(message(input));
    }

    case "quotation_sent": {
      const { conversationId, quotationId } = content.payload;
      const fields = await quotationFields(db, quotationId);

      if (!fields) return null;

      const { quote, date, total, version } = fields;

      if (
        quote.status === "outdated" ||
        quote.status === "superseded" ||
        quote.customerResponse !== null ||
        quote.withdrawnAt !== null ||
        (quote.expiresAt !== null && Date.parse(quote.expiresAt) <= Date.now())
      )
        return null;

      const message =
        quote.version > 1 ? messages.quotationUpdated : messages.quotationReady;

      return toCustomer(
        message({
          ...customer,
          url: appUrl("/app/messages", {
            conversation: conversationId,
            quotation: quotationId,
          }),
          date,
          total,
          version,
          downPayment: quotationDownPayment(quote),
          validUntil:
            quote.expiresAt &&
            shortDateAt(quote.expiresAt, booking.time_zone ?? "Asia/Manila"),
        }),
      );
    }

    case "quotation_responded": {
      const fields = await quotationFields(db, content.payload.quotationId);

      if (!fields) return null;

      const { quote, date, total, version } = fields;
      const message = {
        accepted: messages.quotationAccepted,
        changes_requested: messages.quotationChangesRequested,
        declined: messages.quotationDeclined,
        withdrawn: messages.quotationAcceptanceWithdrawn,
      }[content.payload.response];

      return toOrganizer(
        message({
          ...organizer,
          renewToRespond,
          date,
          total,
          version,
          reason: quote.responseMessage,
        }),
      );
    }

    case "booking_confirmed":
      return toCustomer(
        messages.bookingConfirmed({
          ...customer,
          date: eventDates(content.payload.dates),
        }),
      );

    case "event_day_declined":
      return toCustomer(
        messages.eventDayDeclined({
          ...customer,
          date: longDate(content.payload.date),
          shortDate: shortDate(content.payload.date),
          reason: content.payload.reason,
        }),
      );

    case "event_day_updated": {
      const { change, date, eventDayId, previousDate } = content.payload;

      // Legacy confirmations remain visible in the notification list.
      if (change === "confirmed") return null;

      const input = {
        ...customer,
        date: longDate(date),
        shortDate: shortDate(date),
      };

      if (
        change === "venue_change" ||
        change === "service_change" ||
        change === "edit_day"
      )
        return toCustomer(
          messages.dayChangeApproved({ ...input, kind: change }),
        );

      if (change === "postponed")
        return toCustomer(messages.eventDayPostponed(input));

      if (change === "cancelled")
        return toCustomer(messages.eventDayCancelled(input));

      const days = await listBookingEventDaysData(db, [booking.id]);

      const day = days.get(booking.id)?.find(({ id }) => id === eventDayId);

      if (!day) return null;

      const schedule = {
        time:
          booking.time_zone &&
          timeRange(day.startsAt, day.endsAt, booking.time_zone),
        timezone: zoneLabel(booking.time_zone),
        venue: day.venueName ?? day.packageVenueName,
      };

      return toCustomer(
        messages.eventDayMoved({
          ...customer,
          ...schedule,
          date: previousDate && longDate(previousDate),
          newDate: input.date,
          newShortDate: input.shortDate,
        }),
      );
    }

    case "consultation_updated": {
      const { change, date, kind, location, previous, time, timeZone } =
        content.payload;
      const input = {
        ...customer,
        type: kind,
        date: longDate(date),
        time: clockTime(time),
        timezone: zoneLabel(timeZone),
        location,
      };

      if (change === "cancelled")
        return toCustomer(
          messages.consultationCancelled({
            ...input,
            shortDate: monthDay(date),
          }),
        );

      const start = `${monthDay(date)}, ${clockTime(time)}`;

      return toCustomer(
        change === "scheduled"
          ? messages.consultationScheduled({ ...input, shortDate: start })
          : messages.consultationRescheduled({
              ...input,
              shortDate: start,
              previous:
                previous &&
                `${weekdayDate(previous.date)}, ${clockTime(previous.time)}`,
            }),
      );
    }

    case "day_change_declined":
    case "day_change_requested": {
      const { date, kind, proposedDate } = content.payload;
      const change = {
        kind: kind === "reschedule" ? ("move" as const) : kind,
        date: longDate(date),
        newDate: proposedDate && longDate(proposedDate),
      };

      return content.type === "day_change_declined"
        ? toCustomer(
            messages.dayChangeDeclined({
              ...customer,
              ...change,
              shortDate: shortDate(date),
              reason: content.payload.reason,
            }),
          )
        : toOrganizer(
            messages.dayChangeRequested({
              ...organizer,
              renewToRespond,
              ...change,
              url: appUrl(`${workspace}/change-requests`),
            }),
          );
    }

    case "booking_cancelled_by_customer": {
      const days = await listDays(db, booking.id);

      return toOrganizer(
        messages.bookingCancelledByCustomer({
          ...organizer,
          date: eventDates(days.map(({ date }) => date)),
          reason: await statusReason(db, notification.source_event_id),
        }),
      );
    }
  }
}
