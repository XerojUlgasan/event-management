import { z } from "zod";
import {
  bookingStatusSchema,
  dayChangeDeclineReasonSchema,
} from "./booking-requests.js";

const bookingPayload = {
  bookingRequestId: z.uuid(),
};

// Organizer notifications name their organizer, so links open its workspace.
const organizerPayload = { ...bookingPayload, organizerId: z.uuid() };

const bookingRequestCreated = z.strictObject({
  type: z.literal("booking_request_created"),
  payload: z.strictObject({
    ...bookingPayload,
    organizerId: z.uuid().optional(),
  }),
});

const bookingStatusUpdated = z.strictObject({
  type: z.literal("booking_status_updated"),
  payload: z.strictObject({
    ...bookingPayload,
    status: bookingStatusSchema,
    reason: dayChangeDeclineReasonSchema.optional(),
  }),
});

const quotationSent = z.strictObject({
  type: z.literal("quotation_sent"),
  payload: z.strictObject({
    ...bookingPayload,
    conversationId: z.uuid(),
    quotationId: z.uuid(),
    version: z.int().positive(),
  }),
});

// Dates are saved with the notification because the booking can change again.
const eventDayUpdated = z.strictObject({
  type: z.literal("event_day_updated"),
  payload: z.strictObject({
    ...bookingPayload,
    eventDayId: z.uuid(),
    change: z.enum([
      "confirmed",
      "moved",
      "postponed",
      "cancelled",
      "venue_change",
      "service_change",
      "edit_day",
    ]),
    date: z.iso.date(),
    previousDate: z.iso.date().nullable(),
  }),
});

const eventDayDeclined = z.strictObject({
  type: z.literal("event_day_declined"),
  payload: z.strictObject({
    ...bookingPayload,
    eventDayId: z.uuid(),
    date: z.iso.date(),
    reason: dayChangeDeclineReasonSchema,
  }),
});

const bookingConfirmed = z.strictObject({
  type: z.literal("booking_confirmed"),
  payload: z.strictObject({
    ...bookingPayload,
    quotationId: z.uuid(),
    dates: z.array(z.iso.date()).min(1),
  }),
});

const consultationUpdated = z.strictObject({
  type: z.literal("consultation_updated"),
  payload: z.strictObject({
    ...bookingPayload,
    change: z.enum(["scheduled", "rescheduled", "cancelled"]),
    kind: z.enum(["call", "visit"]),
    date: z.iso.date(),
    time: z.string(),
    timeZone: z.string(),
    location: z.string(),
    previous: z
      .strictObject({ date: z.iso.date(), time: z.string() })
      .nullable(),
  }),
});

const dayChange = {
  kind: z.enum([
    "cancel",
    "reschedule",
    "venue_change",
    "service_change",
    "edit_day",
  ]),
  date: z.iso.date(),
  proposedDate: z.iso.date().nullable(),
};

const dayChangeDeclined = z.strictObject({
  type: z.literal("day_change_declined"),
  payload: z.strictObject({
    ...bookingPayload,
    ...dayChange,
    reason: dayChangeDeclineReasonSchema,
  }),
});

const dayChangeRequested = z.strictObject({
  type: z.literal("day_change_requested"),
  payload: z.strictObject({ ...organizerPayload, ...dayChange }),
});

const bookingCancelledByCustomer = z.strictObject({
  type: z.literal("booking_cancelled_by_customer"),
  payload: z.strictObject(organizerPayload),
});

const quotationResponded = z.strictObject({
  type: z.literal("quotation_responded"),
  payload: z.strictObject({
    ...organizerPayload,
    quotationId: z.uuid(),
    response: z.enum([
      "accepted",
      "changes_requested",
      "declined",
      "withdrawn",
    ]),
  }),
});

const paymentReceived = z.strictObject({
  type: z.literal("payment_received"),
  payload: z.strictObject({
    ...organizerPayload,
    amountMinor: z.int().nonnegative(),
    currency: z.string(),
    /** The payment was recorded, but its venue time was no longer free. */
    needsReview: z.literal(true).optional(),
  }),
});

const paymentSent = z.strictObject({
  type: z.literal("payment_sent"),
  payload: z.strictObject({
    ...bookingPayload,
    amountMinor: z.int().nonnegative(),
    currency: z.string(),
  }),
});

// Sent to owners and admins before and after their subscription ends.
const subscriptionReminder = z.strictObject({
  type: z.literal("subscription_reminder"),
  payload: z.strictObject({
    organizerId: z.uuid(),
    kind: z.enum(["week", "day", "expired", "grace_ending"]),
    expiresAt: z.iso.datetime(),
    graceEndsAt: z.iso.datetime(),
  }),
});

export const notificationContentSchema = z.discriminatedUnion("type", [
  bookingRequestCreated,
  bookingStatusUpdated,
  quotationSent,
  eventDayUpdated,
  eventDayDeclined,
  bookingConfirmed,
  consultationUpdated,
  dayChangeDeclined,
  dayChangeRequested,
  bookingCancelledByCustomer,
  quotationResponded,
  subscriptionReminder,
  paymentReceived,
  paymentSent,
]);

const notificationFields = {
  id: z.uuid(),
  createdAt: z.iso.datetime(),
  readAt: z.iso.datetime().nullable(),
};

const bookingNotificationFields = {
  ...notificationFields,
  booking: z
    .strictObject({
      eventType: z.string(),
      preferredDate: z.iso.date().nullable(),
    })
    .optional(),
};

export const notificationSchema = z.discriminatedUnion("type", [
  bookingRequestCreated.extend(bookingNotificationFields),
  bookingStatusUpdated.extend(bookingNotificationFields),
  quotationSent.extend(bookingNotificationFields),
  eventDayUpdated.extend(bookingNotificationFields),
  eventDayDeclined.extend(bookingNotificationFields),
  bookingConfirmed.extend(bookingNotificationFields),
  consultationUpdated.extend(bookingNotificationFields),
  dayChangeDeclined.extend(bookingNotificationFields),
  dayChangeRequested.extend(bookingNotificationFields),
  bookingCancelledByCustomer.extend(bookingNotificationFields),
  quotationResponded.extend(bookingNotificationFields),
  subscriptionReminder.extend(notificationFields),
  paymentReceived.extend(bookingNotificationFields),
  paymentSent.extend(bookingNotificationFields),
]);

export const notificationPageSchema = z.strictObject({
  notifications: z.array(notificationSchema),
  unreadCount: z.int().nonnegative(),
  nextCursor: z.string().nullable(),
});

export const NOTIFICATIONS_CHANGED = "notifications_changed";

export const notificationsChangedSchema = z.strictObject({
  type: z.literal(NOTIFICATIONS_CHANGED),
});

export type NotificationContent = z.infer<typeof notificationContentSchema>;

export type Notification = z.infer<typeof notificationSchema>;

export type NotificationPage = z.infer<typeof notificationPageSchema>;
