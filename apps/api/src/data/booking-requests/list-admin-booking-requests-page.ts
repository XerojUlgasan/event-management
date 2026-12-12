import type {
  CustomerBookingFilters,
  CustomerBookingOptions,
} from "@event-management/contracts/booking-requests";
import { managedBookingScope } from "../organizers/admin-organizer-access.js";
import { selectSubmittedBookings } from "./select-submitted-bookings.js";
import { sql, type Kysely, type Transaction } from "kysely";
import type { DB } from "../../db/types.js";
import { keysetPredicate, utcTimestampSql } from "../../utils/sql-page.js";

type Database = Kysely<DB> | Transaction<DB>;

// A newer inquiry can explicitly have no package, even after an organizer attaches one.
const savedPackageId = sql<string | null>`case when inquiry_details is null
  then package_id::text else inquiry_details #>> '{package,id}' end`;

const savedServices = sql`select service->>'serviceId' as id, service->>'name' as name
  from jsonb_array_elements(coalesce(inquiry_details->'services', requested_services)) as service
  where service->>'origin' is distinct from 'admin' and service->>'serviceId' is not null`;

export async function customerBookingOptions(db: Database, customerId: string) {
  const history = selectSubmittedBookings(db)
    .where("customer_id", "=", customerId)
    .clearSelect()
    .select([
      "id",
      "organizer_id",
      "submitted_at",
      "inquiry_details",
      "venue_id",
      savedPackageId.as("saved_package_id"),
      "requested_services",
    ]);

  // Return one label per identity, preferring the latest saved spelling after a rename.
  const { rows } = await sql<{
    kind: keyof CustomerBookingOptions;
    id: string;
    name: string;
    organizerId: string;
    slug: string;
  }>`
    select distinct on (choice.kind, choice.id)
      choice.kind, choice.id, choice.name, o.slug, b.organizer_id as "organizerId"
    from (${history}) b
    join organizers o on o.id = b.organizer_id
    left join packages p on p.id = b.saved_package_id::uuid and p.organizer_id = b.organizer_id
    left join venues v on v.id = b.venue_id and v.organizer_id = b.organizer_id
    cross join lateral (
      select 'organizers' as kind, o.id::text as id, o.name
      union all select 'packages', b.saved_package_id, coalesce(b.inquiry_details #>> '{package,name}', p.name)
      union all select 'venues', b.venue_id::text, coalesce(b.inquiry_details #>> '{venue,name}', v.name)
      union all select 'services', s.id, s.name from (${savedServices}) s
    ) choice
    where choice.id is not null and choice.name is not null
    order by choice.kind, choice.id, b.submitted_at desc, b.id desc
  `.execute(db);
  const options: CustomerBookingOptions = {
    organizers: [],
    packages: [],
    services: [],
    venues: [],
  };

  const organizerNames = new Set<string>();
  const duplicates = new Set<string>();

  for (const { kind, name } of rows) {
    if (kind !== "organizers") continue;

    if (organizerNames.has(name)) duplicates.add(name);

    organizerNames.add(name);
  }

  for (const { kind, id, name, organizerId, slug } of rows.sort((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    if (kind === "organizers")
      options.organizers.push({
        id,
        name: duplicates.has(name) ? `${name} (@${slug})` : name,
      });
    else options[kind].push({ id, name, organizerId });
  }

  return options;
}

export const listAdminBookingRequestsPageData = (
  db: Database,
  input: {
    filters?: CustomerBookingFilters;
    status?: string;
    preferredDate?: string;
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

  const filters = input.filters;

  if (filters?.organizerId)
    query = query.where("organizer_id", "=", filters.organizerId);

  if (filters?.venueId) query = query.where("venue_id", "=", filters.venueId);

  if (filters?.packageId)
    query = query.where(sql<boolean>`${savedPackageId} = ${filters.packageId}`);

  if (filters?.serviceId)
    query = query.where(sql<boolean>`exists (
    select 1 from (${savedServices}) s where s.id = ${filters.serviceId}
  )`);

  if (input.preferredDate)
    query = query.where(sql<boolean>`(
    (requested_days IS NULL AND preferred_date = ${input.preferredDate}) OR
    EXISTS (SELECT 1 FROM jsonb_array_elements(requested_days) AS requested(day) WHERE day->>'date' = ${input.preferredDate})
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
