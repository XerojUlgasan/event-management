import { z } from "zod";

export const bookingStatusSchema = z.enum([
  "under_review",
  "needs_details",
  "accepted",
  "declined",
  "cancelled",
]);

export type BookingStatus = z.infer<typeof bookingStatusSchema>;

export const salesMilestoneSchema = z.enum([
  "booking_confirmed",
  "inquiry_closed",
  "quote_sent",
]);

export type SalesMilestone = z.infer<typeof salesMilestoneSchema>;

export const inquiryTerminalStateSchema = z.enum([
  "confirmed",
  "declined",
  "cancelled",
  "closed",
]);

export function inquiryTerminalState(booking: {
  status: string;
  salesMilestone?: SalesMilestone | null;
}) {
  if (booking.salesMilestone === "booking_confirmed") return "confirmed";

  if (booking.status === "declined" || booking.status === "cancelled")
    return booking.status;

  if (booking.salesMilestone === "inquiry_closed") return "closed";

  return null;
}
