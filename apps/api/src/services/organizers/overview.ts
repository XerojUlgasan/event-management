import { sql, type Kysely } from "kysely";
import {
  overviewTimeZone,
  type OrganizerOverviewData,
  type OverviewQuery,
} from "@event-management/contracts/organizer-overview";
import type { DB } from "../../db/types.js";
import { bookingMilestone } from "../booking-requests/booking-request-response.js";
import {
  effectiveVenueVersionId,
  effectiveVenueJoins,
} from "../../data/booking-requests/effective-day-venue.js";

const catalog = {
  packages: {
    selection: "event_days_package",
    versions: "package_versions",
    key: "package_version_id",
    detail: sql`version.event_type::text`,
  },
  venues: {
    versions: "venue_versions",
    detail: sql`version.location`,
  },
  services: {
    selection: "event_days_services",
    versions: "service_versions",
    key: "service_version_id",
    detail: sql`version.event_type::text`,
  },
} as const;

type Collection = keyof typeof catalog;

function selections(category: Collection) {
  if (category === "venues")
    return sql`
      select b.at, item.name, 'venues'::text as category
      from submissions b
      join event_days d on d.booking_request_id = b.id
      ${effectiveVenueJoins}
      join venue_versions item on item.id = ${effectiveVenueVersionId} and item.organizer_id = b.organizer_id
      where d.status not in ('moved', 'declined')`;

  const { selection, key, versions } = catalog[category];

  const includedService = category === "services"
    ? sql`
      left join event_days_package dp on dp.event_day_id = d.id
      left join package_version_services included
        on included.package_version_id = dp.package_version_id and included.service_id = s.service_id
    `
    : sql``;
  const pin = category === "services"
    ? sql`coalesce(included.service_version_id, s.service_version_id)`
    : sql.ref("s." + key);

  return sql`
    select b.at, item.name, ${category}::text as category
    from submissions b
    join event_days d on d.booking_request_id = b.id
    join ${sql.table(selection)} s on s.event_day_id = d.id
    ${includedService}
    join ${sql.table(versions)} item on item.id = ${pin}
      and item.organizer_id = b.organizer_id
    where d.status not in ('moved', 'declined')`;
}

export async function getOrganizerOverview(
  db: Kysely<DB>,
  organizerId: string,
  { category, period }: OverviewQuery,
) {
  const unit = { day: "hour", week: "day", month: "day", year: "month" }[
    period
  ];
  const zone = overviewTimeZone;
  const start = sql`bounds.start_at at time zone ${zone}`;
  const end = sql`bounds.end_at at time zone ${zone}`;
  const submissions = sql`
    select b.id, b.organizer_id, b.submitted_at as at, b.id as booking_id,
      coalesce(nullif(b.contact_name,''),'Customer') as name, b.event_type as detail, b.status::text
    from booking_requests b cross join bounds
    where b.organizer_id = ${organizerId} and b.submitted_at >= ${start} and b.submitted_at < ${end}`;
  const events = sql`
    select d.id, d.starts_at as at, b.id as booking_id,
      coalesce(nullif(b.contact_name,''),'Customer') as name, b.event_type as detail, d.status::text
    from event_days d join booking_requests b on b.id = d.booking_request_id cross join bounds
    where b.organizer_id = ${organizerId} and b.submitted_at is not null and d.status = 'scheduled'
      and d.starts_at >= ${start} and d.starts_at < ${end}`;
  const records = category === "events" ? events : submissions;
  let latest = sql`select * from submissions`;
  let activity = sql`select at from submissions`;
  let breakdown = sql`select coalesce(detail,'Unspecified') as name from submissions`;

  if (category === "bookings") {
    breakdown = sql`select initcap(category) as name from (
      ${selections("packages")} union all ${selections("venues")} union all ${selections("services")}
    ) items`;
  } else if (category !== "events") {
    activity = selections(category);
    breakdown = sql`select name from activity`;
    latest = sql`select item.id, item.created_at as at, null::uuid as booking_id, version.name, ${catalog[category].detail} as detail,
       case when item.archived_at is not null then 'archived' when version.published_at is null then 'draft' else 'published' end as status
       from ${sql.table(category)} item
       join ${sql.table(catalog[category].versions)} version on version.id = item.current_version_id
       cross join bounds
       where item.organizer_id = ${organizerId} and item.created_at >= ${start} and item.created_at < ${end}
       ${category === "venues" ? sql`` : sql`and item.deleted_at is null`}
       ${category === "packages" ? sql`and package_type = 'catalog'` : sql``}`;
  }

  const milestone =
    category === "bookings"
      ? sql`(select ${bookingMilestone} from booking_requests b
    left join inquiry_workflows w on w.booking_request_id=b.id where b.id=recent.id)`
      : sql`null`;
  const days =
    category === "bookings"
      ? sql`(select coalesce(json_agg(json_build_object('status',d.status)), '[]')
    from event_days d where d.booking_request_id=recent.id)`
      : sql`'[]'::json`;

  // A single snapshot keeps the chart, item counts and latest records consistent.
  const { rows } = await sql<OrganizerOverviewData>`
    with anchor as (select date_trunc(${period}, now() at time zone ${zone}) as start_at),
    bounds as (select start_at, start_at + ${"1 " + period}::interval as end_at from anchor),
    submissions as (${records}), activity as (${activity}),
    buckets as (select date_trunc(${unit}, at at time zone ${zone}) as bucket, count(*)::int as n from activity group by 1),
    groups_by_name as (select name, count(*)::int as count from (${breakdown}) items group by name),
    recent as (${latest} order by at desc, id desc limit 4)
    select start_at::date::text as start,
      array(select coalesce(n,0) from generate_series(start_at, end_at - interval '1 second', ${"1 " + unit}::interval) as series(bucket)
        left join buckets using (bucket) order by bucket) as values,
      coalesce((select json_agg(g order by count desc, name) from groups_by_name g), '[]') as breakdown,
      coalesce((select json_agg(json_build_object('id',id,'bookingId',booking_id,'name',name,'detail',detail,
        'milestone',${milestone},'eventDays',${days},
        'status',status,'at',to_char(at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) order by at desc,id desc)
        from recent), '[]') as latest
    from bounds`.execute(db);

  return rows[0];
}
