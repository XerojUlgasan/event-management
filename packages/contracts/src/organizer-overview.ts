import { z } from "zod";
import {
  bookingStatusSchema,
  eventDayStatusSchema,
  salesMilestoneSchema,
} from "./booking-requests.js";

export const overviewQuery = z.object({
  category: z.enum(["bookings", "packages", "events", "venues", "services"]),
  period: z.enum(["day", "week", "month", "year"]),
});

export type OverviewQuery = z.infer<typeof overviewQuery>;

export const overviewTimeZone = "Asia/Manila";

const count = z.number().int().nonnegative();

export const overviewSchema = z.object({
  start: z.iso.date(),
  values: z.array(count),
  breakdown: z.array(z.object({ name: z.string(), count })),
  latest: z.array(
    z.object({
      id: z.uuid(),
      bookingId: z.uuid().nullable(),
      name: z.string(),
      detail: z.string().nullable(),
      milestone: salesMilestoneSchema.nullable(),
      eventDays: z.array(z.object({ status: eventDayStatusSchema })),
      status: z.union([
        bookingStatusSchema,
        z.enum(["scheduled", "published", "draft", "archived"]),
      ]),
      at: z.iso.datetime(),
    }),
  ),
});

export type OrganizerOverviewData = z.infer<typeof overviewSchema>;

export const organizerEventDaySchema = z.object({
  id: z.uuid(),
  inquiryId: z.uuid(),
  day: z.iso.date(),
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  timeZone: z.string().nullable(),
  eventType: z.string().nullable(),
  contactName: z.string().nullable(),
  status: eventDayStatusSchema,
  canPrepare: z.boolean(),
});

export type OrganizerEventDay = z.infer<typeof organizerEventDaySchema>;

export const organizerWeekSchema = z.object({
  today: z.iso.date(),
  eventDays: z.array(organizerEventDaySchema),
  nextDayId: z.uuid().nullable(),
  checklist: z.object({ total: count, done: count }).nullable(),
  hasBookings: z.boolean(),
  month: z.object({ requests: count, scheduled: count }),
});

export type OrganizerWeek = z.infer<typeof organizerWeekSchema>;

export const overviewAttentionSchema = z.object({
  total: count,
  items: z.array(
    z.object({
      inquiryId: z.uuid(),
      customer: z.string(),
      eventType: z.string().nullable(),
      kind: z.enum(["new", "reply", "follow-up"]),
      detail: z.string().nullable(),
    }),
  ),
});

export type OverviewAttention = z.infer<typeof overviewAttentionSchema>;
