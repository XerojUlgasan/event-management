import {
  dailyCapacityAcknowledgement,
  type DailyCapacityAdvisory,
  type DailyCapacityStatus,
} from "@event-management/contracts/daily-capacity";
import { sql, type Kysely, type Transaction } from "kysely";
import type { DB } from "../../db/types.js";

export type Database = Kysely<DB> | Transaction<DB>;

export type DailyCapacityTarget = { venueId: string; date: string };

const key = (target: DailyCapacityTarget) =>
  `${target.venueId.toLowerCase()}:${target.date}`;

export function dedupeTargets(
  targets: readonly DailyCapacityTarget[],
): DailyCapacityTarget[] {
  const seen = new Map<string, DailyCapacityTarget>();

  for (const target of targets)
    seen.set(key(target), {
      venueId: target.venueId.toLowerCase(),
      date: target.date,
    });

  return [...seen.values()].sort((a, b) => key(a).localeCompare(key(b)));
}

type VenueLimitRow = {
  id: string;
  name: string | null;
  daily_booking_limit: number | null;
};

/**
 * Locks venue rows in deterministic id order so concurrent scheduling writes
 * for the same venue serialize before their counts are recomputed.
 * `daily_booking_limit` is read as raw SQL until the generated table types
 * include the catalog writer's column.
 */
export async function lockVenueDailyLimits(
  trx: Transaction<DB>,
  organizerId: string,
  venueIds: readonly string[],
) {
  const ids = [...new Set(venueIds.map((id) => id.toLowerCase()))].sort();

  if (!ids.length) return new Map<string, VenueLimitRow>();

  const { rows } = await sql<VenueLimitRow>`
    select v.id, vv.name, v.daily_booking_limit
    from venues as v
    left join venue_versions as vv on vv.id = v.current_version_id
    where v.organizer_id = ${organizerId}
      and v.id in (${sql.join(ids)})
    order by v.id
    for no key update of v`.execute(trx);

  return new Map(rows.map((row) => [row.id.toLowerCase(), row]));
}

export async function readVenueDailyLimits(
  db: Database,
  organizerId: string,
  venueIds: readonly string[],
) {
  const ids = [...new Set(venueIds.map((id) => id.toLowerCase()))].sort();

  // Kysely's executor accepts raw fragments from sql.join; callers pass the
  // transaction/executor directly so the fragments bind correctly.
  const rows =
    ids.length === 0
      ? []
      : (
          await sql<VenueLimitRow>`
            select v.id, vv.name, v.daily_booking_limit
            from venues as v
            left join venue_versions as vv on vv.id = v.current_version_id
            where v.organizer_id = ${organizerId}
              and v.id in (${sql.join(ids)})
            order by v.id`.execute(db as Kysely<DB>)
        ).rows;

  return new Map(rows.map((row) => [row.id.toLowerCase(), row]));
}

/** Distinct confirmed bookings using the venue on the saved start date. */
export async function countScheduledVenueBookings(
  db: Database,
  organizerId: string,
  target: DailyCapacityTarget,
  bookingId?: string | null,
) {
  const { rows } = await sql<{ count: number; already_counted: boolean }>`
    with used as (
      select d.booking_request_id
      from event_days as d
      inner join booking_requests as b
        on b.id = d.booking_request_id and b.organizer_id = ${organizerId}
      inner join (
        select event_day_id, venue_id from event_days_venue
        union
        select p.event_day_id, pv.venue_id
        from event_days_package as p
        inner join package_versions as pv
          on pv.id = p.package_version_id
         and pv.package_id = p.package_id
        where pv.venue_id is not null
      ) as uid on uid.event_day_id = d.id
      where d.status = 'scheduled'
        and d.event_date::text = ${target.date}
        and uid.venue_id = ${target.venueId.toLowerCase()}
    )
    select count(distinct booking_request_id)::integer as count,
           coalesce(bool_or(booking_request_id = ${bookingId}::uuid), false)
             as already_counted
    from used`.execute(db as Kysely<DB>);

  const row = rows[0];

  return {
    count: Number(row?.count ?? 0),
    alreadyCounted: Boolean(row?.already_counted),
  };
}

/** Venues a stored day uses: direct selection plus pinned package venue. */
export async function venueIdsForStoredDay(db: Database, eventDayId: string) {
  const { rows } = await sql<{ venue_id: string }>`
    select venue_id from event_days_venue where event_day_id = ${eventDayId}
    union
    select pv.venue_id
    from event_days_package as p
    inner join package_versions as pv
      on pv.id = p.package_version_id and pv.package_id = p.package_id
    where p.event_day_id = ${eventDayId} and pv.venue_id is not null`.execute(
    db as Kysely<DB>,
  );

  return rows.map((row) => row.venue_id.toLowerCase());
}

/**
 * Venues a proposed move would use. `previous` is the stored source day when
 * the package is unchanged, so its pinned version resolves the package venue.
 */
export async function venueIdsForProposedPlan(
  db: Database,
  organizerId: string,
  plan: { venueId: string | null; packageId: string | null },
  previous?: {
    packageId: string | null;
    packageVersionId: string | null;
  } | null,
) {
  const venues = new Set<string>();

  if (plan.venueId) venues.add(plan.venueId.toLowerCase());

  if (plan.packageId) {
    let packageVenueId: string | null = null;

    if (
      previous?.packageId?.toLowerCase() === plan.packageId.toLowerCase() &&
      previous.packageVersionId
    ) {
      const { rows } = await sql<{ venue_id: string | null }>`
        select venue_id from package_versions
        where id = ${previous.packageVersionId}`.execute(db as Kysely<DB>);

      packageVenueId = rows[0]?.venue_id ?? null;
    } else {
      const { rows } = await sql<{ venue_id: string | null }>`
        select pv.venue_id
        from packages as p
        inner join package_versions as pv on pv.id = p.current_version_id
        where p.id = ${plan.packageId}
          and p.organizer_id = ${organizerId}`.execute(db as Kysely<DB>);

      packageVenueId = rows[0]?.venue_id ?? null;
    }

    if (packageVenueId) venues.add(packageVenueId.toLowerCase());
  }

  return [...venues].sort();
}

async function buildStatuses(
  db: Database,
  organizerId: string,
  targets: readonly DailyCapacityTarget[],
  venueLimits: ReadonlyMap<string, VenueLimitRow>,
  bookingId: string | null,
): Promise<DailyCapacityStatus[]> {
  const statuses: DailyCapacityStatus[] = [];

  for (const target of dedupeTargets(targets)) {
    const venue = venueLimits.get(target.venueId);

    if (!venue) continue;

    const { count, alreadyCounted } = await countScheduledVenueBookings(
      db,
      organizerId,
      target,
      bookingId,
    );
    const limit = venue.daily_booking_limit;
    const projectedCount = count + (alreadyCounted ? 0 : 1);
    const base = {
      venueId: target.venueId,
      venueName: venue.name,
      date: target.date,
      count,
      limit,
      projectedCount,
    };

    statuses.push({
      ...base,
      acknowledgement:
        limit === null
          ? null
          : dailyCapacityAcknowledgement({ ...base, limit }),
    });
  }

  return statuses;
}

/**
 * Recomputes organizer-only advisories for the given venue/date pairs.
 * When `lock` is set the venue rows are locked (deterministic order) before
 * counting, inside the caller's write transaction.
 */
export async function loadDailyCapacityAdvisories(
  db: Database,
  input: {
    organizerId: string;
    bookingId: string | null;
    targets: readonly DailyCapacityTarget[];
    lock?: boolean;
    trx?: Transaction<DB>;
  },
): Promise<DailyCapacityAdvisory[]> {
  const targets = dedupeTargets(input.targets);

  if (!targets.length) return [];

  const venueLimits = input.lock
    ? await lockVenueDailyLimits(
        input.trx ?? (db as Transaction<DB>),
        input.organizerId,
        targets.map(({ venueId }) => venueId),
      )
    : await readVenueDailyLimits(
        db,
        input.organizerId,
        targets.map(({ venueId }) => venueId),
      );

  const statuses = await buildStatuses(
    db,
    input.organizerId,
    targets,
    venueLimits,
    input.bookingId,
  );

  return statuses.filter(
    (status): status is DailyCapacityAdvisory => status.limit !== null,
  );
}

/** Planning read: per-venue count/limit for one date, staff-authorized. */
export async function loadDailyCapacityStatus(
  db: Database,
  input: {
    organizerId: string;
    venueId: string;
    date: string;
    bookingId: string | null;
  },
): Promise<DailyCapacityStatus | null> {
  const venueLimits = await readVenueDailyLimits(db, input.organizerId, [
    input.venueId,
  ]);

  if (!venueLimits.has(input.venueId.toLowerCase())) return null;

  const [status] = await buildStatuses(
    db,
    input.organizerId,
    [{ venueId: input.venueId, date: input.date }],
    venueLimits,
    input.bookingId,
  );

  return status ?? null;
}
