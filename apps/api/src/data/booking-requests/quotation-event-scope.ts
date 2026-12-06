import { createHash } from "node:crypto";
import { storedSectionsSchema } from "@event-management/contracts/catalog-canvas";
import type { EventScope } from "@event-management/contracts/inquiry-confirmation";
import { inquiryDetailsSchema } from "@event-management/contracts/organizer-inquiry";
import type { Selectable, Transaction } from "kysely";
import type { BookingRequests, DB, Packages } from "../../db/types.js";
import { canvasServiceIds } from "../../utils/catalog-canvas.js";
import { z } from "zod";

export async function quotationEventScope(
  db: Transaction<DB>,
  booking: Selectable<BookingRequests>,
  pkg: Selectable<Packages>,
  terms: string | null,
): Promise<EventScope> {
  const details = booking.inquiry_details
    ? inquiryDetailsSchema.parse(booking.inquiry_details)
    : null;
  const days = z
    .array(z.object({ date: z.string() }))
    .parse(booking.requested_days ?? []);
  const ids = [...canvasServiceIds(storedSectionsSchema.parse(pkg.canvas))];
  const included = ids.length
    ? await db
        .selectFrom("services")
        .select("name")
        .where("organizer_id", "=", booking.organizer_id)
        .where("id", "in", ids)
        .orderBy("name")
        .execute()
    : [];
  return {
    eventType: booking.event_type ?? "Event",
    dates: days.length
      ? days.map((d) => d.date)
      : booking.preferred_date
        ? [booking.preferred_date]
        : [],
    startTime: booking.starts_at?.toISOString() ?? null,
    endTime: booking.ends_at?.toISOString() ?? null,
    timeZone: booking.time_zone,
    guestCount: booking.guest_count,
    venue:
      details?.venue?.name ??
      details?.venueDetails ??
      booking.preferred_venue_location,
    packageName: pkg.name,
    services: included.map((s) => s.name),
    setupWindow: null,
    commitments: null,
    terms,
  };
}

export function quotationScopeRevision(scope: EventScope) {
  return createHash("sha256")
    .update(JSON.stringify({ ...scope, terms: null }))
    .digest("hex");
}
