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
