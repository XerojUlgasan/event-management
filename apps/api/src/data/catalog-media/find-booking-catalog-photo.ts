import { sql, type Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import { canAdminAccessOrganizer } from "../auth/can-admin-access-organizer.js";
import { hasBookingSubmissionSource } from "../booking-requests/submission-source.js";
import { listOrganizerInquiryMembershipsData } from "../auth/list-organizer-inquiry-memberships.js";

const kinds = {
  package: {
    table: "packages",
    selection: "event_days_package",
    column: "package_id",
  },
  service: {
    table: "services",
    selection: "event_days_services",
    column: "service_id",
  },
  venue: { table: "venues", selection: "event_days_venue", column: "venue_id" },
} as const;

export function findBookingCatalogPhotoData(
  db: Kysely<DB>,
  bookingId: string,
  kind: keyof typeof kinds,
  listingId: string,
  user: { id: string; role: string },
) {
  const { table, selection, column } = kinds[kind];

  return db
    .selectFrom("booking_requests as b")
    .innerJoin("event_days as d", "d.booking_request_id", "b.id")
    .innerJoin(
      sql<{
        event_day_id: string;
        listing_id: string;
      }>`(select event_day_id, ${sql.ref(column)} as listing_id from ${sql.table(selection)})`.as(
        "chosen",
      ),
      "chosen.event_day_id",
      "d.id",
    )
    .innerJoin(
      sql<{
        id: string;
        organizer_id: string;
        thumbnail_media_id: string | null;
      }>`${sql.table(table)}`.as("listing"),
      "listing.id",
      "chosen.listing_id",
    )
    .innerJoin(
      "media_assets as media",
      "media.id",
      "listing.thumbnail_media_id",
    )
    .selectAll("media")
    .where("b.id", "=", bookingId)
    .where("b.submitted_at", "is not", null)
    .where("listing.id", "=", listingId)
    .whereRef("listing.organizer_id", "=", "b.organizer_id")
    .whereRef("media.organizer_id", "=", "b.organizer_id")
    .where("media.kind", "=", "image")
    .where("media.source", "=", "upload")
    .where((eb) =>
      eb.or([
        eb("b.customer_id", "=", user.id),
        ...(user.role !== "super_admin"
          ? [canAdminAccessOrganizer(eb.ref("b.organizer_id"), user.id)]
          : []),
        eb.and([
          hasBookingSubmissionSource("b", "storefront"),
          eb.exists(
            listOrganizerInquiryMembershipsData(db, user.id, user.role).where(
              "o.id",
              "=",
              sql<string>`${sql.ref("b.organizer_id")}`,
            ),
          ),
        ]),
      ]),
    )
    .executeTakeFirst();
}
