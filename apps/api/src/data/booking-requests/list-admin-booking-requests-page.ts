import type {
  CustomerBookingFilters,
  CustomerBookingOptions,
} from "@event-management/contracts/booking-requests";
import { managedBookingScope } from "../organizers/admin-organizer-access.js";
import { selectSubmittedBookings } from "./select-submitted-bookings.js";
import { hasBookingSubmissionSource } from "./submission-source.js";
import {
  effectiveVenueId,
  effectiveVenueJoins,
  effectiveVenueVersionId,
} from "./effective-day-venue.js";
import { sql, type Kysely, type Transaction } from "kysely";
import type { DB } from "../../db/types.js";
import { keysetPredicate, utcTimestampSql } from "../../utils/sql-page.js";

type Database = Kysely<DB> | Transaction<DB>;

export async function customerBookingOptions(db: Database, customerId: string) {
  const { rows } = await sql<{
    kind: keyof CustomerBookingOptions;
    id: string;
    name: string;
    organizerId: string;
    organizerSlug: string;
  }>`
    select distinct choice.kind, choice.id, choice.name, b.organizer_id as "organizerId", o.slug as "organizerSlug"
    from booking_requests b join organizers o on o.id=b.organizer_id
    cross join lateral (
      select 'organizers' as kind, o.id::text as id, o.name
      union select 'packages', dp.package_id::text, p.name from event_days d join event_days_package dp on dp.event_day_id=d.id join package_versions p on p.id=dp.package_version_id where d.booking_request_id=b.id
      union select 'venues', v.venue_id::text, v.name from event_days d
      ${effectiveVenueJoins} join venue_versions v on v.id = ${effectiveVenueVersionId}
      where d.booking_request_id=b.id
      union select 'services', ds.service_id::text, s.name
      from event_days d
      join event_days_services ds on ds.event_day_id=d.id
      left join event_days_package dp on dp.event_day_id=d.id
      left join package_version_services included
        on included.package_version_id=dp.package_version_id and included.service_id=ds.service_id
      join service_versions s on s.id=coalesce(included.service_version_id, ds.service_version_id)
      where d.booking_request_id=b.id
    ) choice where b.customer_id=${customerId} and b.submitted_at is not null
  `.execute(db);
  const options: CustomerBookingOptions = {
    organizers: [],
    packages: [],
    services: [],
    venues: [],
  };
  const organizerNameCounts = new Map<string, number>();

  for (const { kind, name } of rows) {
    if (kind === "organizers")
      organizerNameCounts.set(name, (organizerNameCounts.get(name) ?? 0) + 1);
  }

  for (const { kind, id, name, organizerId, organizerSlug } of rows.sort(
    (a, b) => a.name.localeCompare(b.name, "en-PH"),
  )) {
    if (kind === "organizers")
      options.organizers.push({
        id,
        name:
          organizerNameCounts.get(name) === 1
            ? name
            : `${name} (@${organizerSlug})`,
      });
    else options[kind].push({ id, name, organizerId });
  }

  return options;
}

export const listAdminBookingRequestsPageData = (
  db: Database,
  input: {
    status?: import("@event-management/contracts/booking-requests").BookingStatus;
    preferredDate?: string;
    filters?: CustomerBookingFilters;
    viewer:
      | { customerId: string }
      | { adminUserId: string }
      | { organizerId: string; storefrontOnly?: boolean };
    position?: { submittedAt: string; id: string };
    limit: number;
  },
) => {
  let query = selectSubmittedBookings(db).select(
    utcTimestampSql("submitted_at").as("cursor_submitted_at"),
  );

  if (input.status) query = query.where("status", "=", input.status);

  query =
    "customerId" in input.viewer
      ? query.where("customer_id", "=", input.viewer.customerId)
      : "organizerId" in input.viewer
        ? query
            .where("organizer_id", "=", input.viewer.organizerId)
            .$if(Boolean(input.viewer.storefrontOnly), (q) =>
              q.where(
                hasBookingSubmissionSource("booking_requests", "storefront"),
              ),
            )
        : query.where(managedBookingScope(input.viewer.adminUserId));

  const filters = "customerId" in input.viewer ? input.filters : undefined;

  if (filters?.organizerId)
    query = query.where("organizer_id", "=", filters.organizerId);

  if (filters?.packageId)
    query = query.where(sql<boolean>`exists (
    select 1 from event_days d join event_days_package p on p.event_day_id=d.id
    where d.booking_request_id=booking_requests.id and p.package_id=${filters.packageId}::uuid)`);

  if (filters?.venueId)
    query = query.where(sql<boolean>`exists (
    select 1 from event_days d ${effectiveVenueJoins}
    where d.booking_request_id=booking_requests.id and ${effectiveVenueId}=${filters.venueId}::uuid)`);

  if (filters?.serviceId)
    query = query.where(sql<boolean>`exists (
    select 1 from event_days d join event_days_services s on s.event_day_id=d.id
    where d.booking_request_id=booking_requests.id and s.service_id=${filters.serviceId}::uuid)`);

  if (input.preferredDate)
    query = query.where(sql<boolean>`exists (
      select 1 from event_days d where d.booking_request_id = booking_requests.id
      and d.status in ('requested', 'scheduled') and d.event_date = ${input.preferredDate}::date
    )`);

  if (input.position)
    query = query.where(
      keysetPredicate(
        "submitted_at",
        "id",
        input.position.submittedAt,
        input.position.id,
        "<",
      ),
    );

  return query
    .orderBy("submitted_at", "desc")
    .orderBy("id", "desc")
    .limit(input.limit + 1)
    .execute();
};
