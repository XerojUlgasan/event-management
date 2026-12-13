import { inquiryPlanningScope } from "@event-management/contracts/inquiry-workflow";
import {
  hasRequestedInquiryVenue,
  inquiryDetailsSchema,
} from "@event-management/contracts/organizer-inquiry";
import type { Kysely, Selectable } from "kysely";
import type { BookingRequests, DB, Packages } from "../../db/types.js";
import { listBookingEventDaysData } from "./list-booking-event-days.js";
import { listEventServicesData } from "./list-event-services.js";

export function hasBookingVenuePreference(
  booking: Pick<Selectable<BookingRequests>, "venue_id" | "inquiry_details">,
) {
  const details = inquiryDetailsSchema.parse(booking.inquiry_details);

  return !!booking.venue_id || hasRequestedInquiryVenue(details);
}

export async function hasBookingPlanningScope(
  db: Kysely<DB>,
  booking: Selectable<BookingRequests>,
  pkg: Selectable<Packages> | undefined,
) {
  if (pkg || hasBookingVenuePreference(booking)) return true;

  const [days, preferences] = await Promise.all([
    listBookingEventDaysData(db, [booking.id]),
    listEventServicesData(db, [booking.id]),
  ]);

  return inquiryPlanningScope(
    false,
    false,
    preferences.get(booking.id) ?? [],
    (days.get(booking.id) ?? []).filter((day) => day.status === "requested"),
  ).available;
}
