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

const filterId = z.uuid().toLowerCase().optional();

export const customerBookingFiltersSchema = z.object({
  organizerId: filterId,
  packageId: filterId,
  serviceId: filterId,
  venueId: filterId,
});

const organizerOption = z.object({ id: z.uuid(), name: z.string() });

const catalogOption = organizerOption.extend({ organizerId: z.uuid() });

export const customerBookingOptionsSchema = z.object({
  organizers: z.array(organizerOption),
  packages: z.array(catalogOption),
  services: z.array(catalogOption),
  venues: z.array(catalogOption),
});

export type CustomerBookingFilters = z.infer<
  typeof customerBookingFiltersSchema
>;

export type CustomerBookingOptions = z.infer<
  typeof customerBookingOptionsSchema
>;
