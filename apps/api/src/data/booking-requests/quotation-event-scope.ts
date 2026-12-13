import { createHash } from "node:crypto";
import { inquiryAgreedScopeSchema } from "@event-management/contracts/inquiry-workflow";
import type { EventScope } from "@event-management/contracts/inquiry-confirmation";
import { inquiryDetailsSchema } from "@event-management/contracts/organizer-inquiry";
import type { Selectable, Transaction } from "kysely";
import type { BookingRequests, DB, Packages } from "../../db/types.js";
import { hasBookingVenuePreference } from "./booking-planning-scope.js";
import { listEventServicesData } from "./list-event-services.js";
import { packageServiceIds } from "./package-day-services.js";
import {
  listBookingEventDaysData,
  quotedEventDay,
} from "./list-booking-event-days.js";

export const alternativeDatesBlocker =
  "Resolve alternative dates in Planning before issuing a quotation.";

export async function quotationEventScope(
  db: Transaction<DB>,
  booking: Selectable<BookingRequests>,
  pkg: Selectable<Packages> | undefined,
  terms: string | null,
): Promise<EventScope> {
  if (!booking.time_zone || !booking.event_type)
    throw new Error("Expected a submitted booking");

  const inquiry = inquiryDetailsSchema.parse(booking.inquiry_details);
  const agreed = inquiryAgreedScopeSchema.parse(booking.agreed_details);
  const days =
    (await listBookingEventDaysData(db, [booking.id])).get(booking.id) ?? [];
  const ids = [...packageServiceIds(pkg?.canvas)];
  const included = ids.length
    ? await db
        .selectFrom("services")
        .select("name")
        .where("organizer_id", "=", booking.organizer_id)
        .where("id", "in", ids)
        .orderBy("name")
        .execute()
    : [];

  const preferences = pkg
    ? []
    : ((await listEventServicesData(db, [booking.id])).get(booking.id) ?? []);

  return {
    eventType: booking.event_type,
    days: days.filter((day) => day.status === "requested").map(quotedEventDay),
    timeZone: booking.time_zone,
    guestCount:
      agreed.guestCount === undefined ? inquiry.guestCount : agreed.guestCount,
    packageName: pkg?.name ?? null,
    ...(!pkg && {
      requestedVenue: hasBookingVenuePreference(booking)
        ? (inquiry.venue?.name ?? inquiry.venuePreference)
        : null,
      requestedServices: preferences
        .filter(({ origin }) => !origin)
        .map(({ serviceId, name, hours }) => ({ serviceId, name, hours })),
    }),
    agreedPackageName: agreed.packageName ?? null,
    budget: agreed.budget === undefined ? inquiry.budget : agreed.budget,
    services: included.map((s) => s.name),
    commitments: agreed.commitments ?? null,
    terms,
  };
}

export function quotationScopeRevision(scope: EventScope) {
  return createHash("sha256")
    .update(JSON.stringify({ ...scope, terms: null }))
    .digest("hex");
}
