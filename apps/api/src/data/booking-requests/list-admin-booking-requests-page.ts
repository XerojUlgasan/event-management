import type {
  CustomerBookingFilters,
  CustomerBookingOptions,
} from "@event-management/contracts/booking-requests";
import { managedBookingScope } from "../organizers/admin-organizer-access.js";
import { selectBookingIntakeServices } from "./booking-intake.js";
import { selectSubmittedBookings } from "./select-submitted-bookings.js";
import { sql, type Kysely, type Transaction } from "kysely";
import type { DB } from "../../db/types.js";
import { keysetPredicate, utcTimestampSql } from "../../utils/sql-page.js";

type Database = Kysely<DB> | Transaction<DB>;

const savedPackageId = sql<
  string | null
>`booking_requests.inquiry_details #>> '{package,id}'`;

const savedVenueId = sql<
  string | null
>`booking_requests.inquiry_details #>> '{venue,id}'`;

function savedCatalogServices(db: Database) {
  return selectBookingIntakeServices(db)
    .where("booking_request_id", "=", sql.ref<string>("booking_requests.id"))
    .where(
      "organizer_id",
      "=",
      sql.ref<string>("booking_requests.organizer_id"),
    )
    .where("service_id", "is not", null);
}

export async function customerBookingOptions(db: Database, customerId: string) {
  const history = selectSubmittedBookings(db)
    .where("customer_id", "=", customerId)
    .clearSelect()
    .select(["id", "organizer_id", "submitted_at", "inquiry_details"]);
  const services = savedCatalogServices(db).select([
    "service_id",
    "service_name",
  ]);

  // Keep the most recent saved label for each catalog identity.
  const { rows } = await sql<{
    kind: keyof CustomerBookingOptions;
    id: string;
    name: string;
    organizerId: string;
    organizerSlug: string;
  }>`
    select distinct on (choice.kind, choice.id)
      choice.kind, choice.id, choice.name,
      booking_requests.organizer_id as "organizerId", o.slug as "organizerSlug"
    from (${history}) booking_requests
    join organizers o on o.id = booking_requests.organizer_id
    cross join lateral (
      select 'organizers' as kind, o.id::text as id, o.name
      union all select 'packages', ${savedPackageId}, inquiry_details #>> '{package,name}'
      union all select 'venues', ${savedVenueId}, inquiry_details #>> '{venue,name}'
      union all select 'services', s.service_id::text, s.service_name from (${services}) s
    ) choice
    where choice.id is not null and choice.name is not null
    order by choice.kind, choice.id, booking_requests.submitted_at desc, booking_requests.id desc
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
    status?: string;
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
              q.where("submission_key", "is not", null),
            )
        : query.where(managedBookingScope(input.viewer.adminUserId));

  const filters = "customerId" in input.viewer ? input.filters : undefined;

  if (filters?.organizerId)
    query = query.where("organizer_id", "=", filters.organizerId);

  if (filters?.packageId)
    query = query.where(savedPackageId, "=", filters.packageId);

  if (filters?.venueId) query = query.where(savedVenueId, "=", filters.venueId);

  if (filters?.serviceId) {
    const matchingServices = savedCatalogServices(db)
      .select("id")
      .where("service_id", "=", filters.serviceId);

    query = query.where((eb) => eb.exists(matchingServices));
  }

  if (input.preferredDate)
    query = query.where(sql<boolean>`exists (
      select 1 from event_days d where d.booking_request_id = booking_requests.id
      and d.status in ('requested', 'scheduled') and d.day = ${input.preferredDate}::date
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
