import { createHash } from "node:crypto";
import { inquiryAgreedScopeSchema } from "@event-management/contracts/inquiry-workflow";
import { storedSectionsSchema } from "@event-management/contracts/catalog-canvas";
import type { EventScope } from "@event-management/contracts/inquiry-confirmation";
import { inquiryDetailsSchema } from "@event-management/contracts/organizer-inquiry";
import type { Selectable, Transaction } from "kysely";
import type { BookingRequests, DB, Packages } from "../../db/types.js";
import { canvasServiceIds } from "../../utils/catalog-canvas.js";
import {
  listBookingEventDaysData,
  quotedEventDay,
} from "./list-booking-event-days.js";

export const alternativeDatesBlocker =
  "Resolve alternative dates in Planning before issuing a quotation.";

export async function quotationEventScope(
  db: Transaction<DB>,
  booking: Selectable<BookingRequests>,
  pkg: Selectable<Packages>,
  terms: string | null,
): Promise<EventScope> {
  if (!booking.time_zone || !booking.event_type)
    throw new Error("Expected a submitted booking");

  const inquiry = inquiryDetailsSchema.parse(booking.inquiry_details);
  const agreed = inquiryAgreedScopeSchema.parse(booking.agreed_details);
  const days =
    (await listBookingEventDaysData(db, [booking.id])).get(booking.id) ?? [];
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
    eventType: booking.event_type,
    days: days.filter((day) => day.status === "requested").map(quotedEventDay),
    timeZone: booking.time_zone,
    guestCount:
      agreed.guestCount === undefined ? inquiry.guestCount : agreed.guestCount,
    packageName: pkg.name,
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
