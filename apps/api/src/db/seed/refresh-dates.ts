import { sql, type RawBuilder } from "kysely";
import type { DB } from "../types.js";
import type { SeedDb } from "./context.js";

// Reuse the fixture writers for the calendar. The lookup keys also pin each
// child to its seeded parent. No deletion, reparenting or account reset.
type CalendarColumns = {
  [T in keyof DB]?: {
    key: (keyof DB[T] & string)[];
    dates: (keyof DB[T] & string)[];
    extra?: RawBuilder<unknown>[];
    where?: RawBuilder<unknown>;
  };
};

const preserveEdit = sql`updated_at=case when t.updated_at=t.created_at then s.updated_at else t.updated_at end`;

const timestamps = ["created_at", "updated_at"] as const;

const booking = ["id", "booking_request_id"] as const;

const catalog = ["id", "organizer_id"] as const;

const dates: CalendarColumns = {
  users: { key: ["id", "role"], dates: ["created_at"], extra: [preserveEdit] },
  organizers: {
    key: ["id"],
    dates: ["published_at"],
    where: sql`t.published_at is not null`,
  },
  organizer_memberships: {
    key: ["organizer_id", "user_id"],
    dates: ["created_at"],
  },
  packages: { key: [...catalog], dates: ["created_at"], extra: [preserveEdit] },
  services: { key: [...catalog], dates: ["created_at"], extra: [preserveEdit] },
  venues: { key: [...catalog], dates: ["created_at"], extra: [preserveEdit] },
  package_versions: {
    key: [...catalog, "package_id"],
    dates: ["created_at", "published_at"],
  },
  service_versions: {
    key: [...catalog, "service_id"],
    dates: ["created_at", "published_at"],
  },
  venue_versions: {
    key: [...catalog, "venue_id"],
    dates: ["created_at", "published_at"],
  },
  showcase_records: {
    key: [...catalog],
    dates: ["created_at", "published_at"],
    extra: [preserveEdit],
    where: sql`t.published_at is not null`,
  },
  media_assets: { key: [...catalog, "storage_key"], dates: ["created_at"] },
  booking_requests: {
    key: [...catalog, "customer_id", "submission_key"],
    dates: [...timestamps, "submitted_at"],
  },
  booking_request_status_history: { key: [...booking], dates: ["created_at"] },
  inquiry_workflows: {
    key: ["booking_request_id", "organizer_id"],
    dates: ["follow_up_due_on", "closed_at"],
    where: sql`t.follow_up_action is not distinct from s.follow_up_action and (t.closed_at is null)=(s.closed_at is null)`,
  },
  inquiry_consultations: {
    key: [...booking, "organizer_id"],
    dates: [...timestamps, "scheduled_at"],
  },
  event_days_package: {
    key: ["event_day_id", "package_id"],
    dates: [...timestamps],
  },
  event_days_services: {
    key: ["id", "event_day_id", "service_id"],
    dates: [...timestamps],
  },
  event_days_venue: {
    key: ["event_day_id", "venue_id"],
    dates: [...timestamps],
  },
  event_day_change_requests: {
    key: [...booking, "event_day_id", "status"],
    dates: ["created_at", "source_day_updated_at", "decided_at"],
    extra: [
      sql`payload=case when t.kind='reschedule' and s.kind='reschedule' then jsonb_set(t.payload, '{proposedDate}', s.payload->'proposedDate') else t.payload end`,
    ],
  },
  booking_quotations: {
    key: [...booking, "status"],
    dates: [
      ...timestamps,
      "sent_at",
      "superseded_at",
      "expired_at",
      "responded_at",
    ],
    where: sql`t.customer_response is not distinct from s.customer_response and t.withdrawn_at is null`,
  },
  event_days_quotations: {
    key: ["id", "booking_quotation_id", "event_day_id"],
    dates: [...timestamps, "reviewed_at"],
    extra: [
      sql`day_snapshot=t.day_snapshot || jsonb_build_object(
    'eventDate',s.day_snapshot->'eventDate','startsAt',s.day_snapshot->'startsAt',
    'endsAt',s.day_snapshot->'endsAt','scopeRevision',s.day_snapshot->'scopeRevision')`,
    ],
  },
  event_days_quotations_items: {
    key: ["id", "quotation_id"],
    dates: [...timestamps],
  },
  event_days_quotation_reviews: {
    key: ["id", "quotation_id", "status"],
    dates: ["created_at", "reviewed_at"],
  },
  booking_payments: {
    key: [...booking, "booking_quotation_id", "status"],
    dates: ["created_at", "checkout_expires_at", "paid_at"],
    where: sql`t.xendit_session_id is null and t.xendit_payment_id is not distinct from s.xendit_payment_id`,
  },
  booking_quotation_credits: {
    key: ["booking_request_id", "booking_quotation_id", "booking_payment_id"],
    dates: ["created_at"],
  },
  // The original three briefs predate deterministic brief IDs.
  inquiry_event_briefs: {
    key: ["booking_request_id", "event_day_id", "quotation_id", "organizer_id"],
    dates: ["confirmed_at"],
  },
  event_checklist_items: {
    key: ["id", "booking_id"],
    dates: [...timestamps, "due_at", "completed_at"],
  },
  event_customer_requirements: {
    key: ["id", "booking_id"],
    dates: [...timestamps, "due_at", "received_at"],
    extra: [
      sql`received_via=case when t.received_via is null or t.received_via='Email' then s.received_via else t.received_via end`,
    ],
  },
  event_timeline_items: {
    key: ["id", "event_day_id"],
    dates: [...timestamps, "scheduled_at", "finished_at"],
    extra: [sql`status=s.status`],
  },
  conversations: {
    key: [...booking, "organizer_id", "customer_id"],
    dates: ["created_at"],
    extra: [
      sql`updated_at=greatest(s.updated_at,(select max(m.created_at) from public.messages m
    where m.conversation_id=t.id and not exists(select from pg_temp.messages demo where demo.id=m.id)))`,
    ],
  },
  messages: {
    key: ["id", "conversation_id", "sender_id"],
    dates: ["created_at"],
    extra: [
      sql`read_at=case when t.read_at=t.created_at+interval '1 minute' then s.read_at else t.read_at end`,
      // Only replace dates in unchanged fixture copy. Preserve customer edits.
      sql`body=case when regexp_replace(t.body,'[0-9]{4}-[0-9]{2}-[0-9]{2}','') =
     regexp_replace(s.body,'[0-9]{4}-[0-9]{2}-[0-9]{2}','') then s.body else t.body end`,
    ],
  },
  notifications: {
    key: [...catalog, "recipient_user_id", "source_event_id", "type"],
    dates: ["created_at"],
    extra: [
      sql`read_at=case when t.read_at=t.created_at then s.read_at else t.read_at end`,
      sql`payload=t.payload || coalesce((select jsonb_object_agg(key,value) from jsonb_each(s.payload)
   where key in ('dates','date','proposedDate','previousDate','time')),'{}'::jsonb)`,
    ],
  },
  audit_events: {
    key: [...catalog, "entity_id", "action"],
    dates: ["created_at"],
  },
};

async function updateDays(db: SeedDb) {
  // A one-day shift can put the first day on the old second date. Move
  // unobstructed rows first, then their neighbours. Never displace a real day.
  // Child triggers advance updated_at; that revision alone is not a calendar change.
  for (let pass = 0; pass < 2; pass++) {
    await sql`update public.event_days t set
    event_date=s.event_date, starts_at=s.starts_at, ends_at=s.ends_at,
    created_at=s.created_at, updated_at=s.updated_at,
    decision_at=case when t.decision_at is not null then coalesce(s.decision_at,t.decision_at) end,
    decision_snapshot=t.decision_snapshot || jsonb_build_object('date',s.event_date,
      'start',extract(epoch from s.starts_at),'end',extract(epoch from s.ends_at))
   from pg_temp.event_days s
   where t.id=s.id and t.booking_request_id=s.booking_request_id
    and (t.event_date,t.starts_at,t.ends_at,t.created_at)
      is distinct from (s.event_date,s.starts_at,s.ends_at,s.created_at)
    and (t.status<>'requested' or not exists (
      select from public.event_days other where other.booking_request_id=t.booking_request_id
        and other.status='requested' and other.id<>t.id and other.event_date=s.event_date))`.execute(
      db,
    );
  }

  const conflicts =
    await sql`select from public.event_days t join pg_temp.event_days s using(id,booking_request_id)
   where t.event_date<>s.event_date limit 1`.execute(db);

  if (conflicts.rows.length)
    throw new Error(
      "A requested day conflicts with the seed calendar. No dates changed.",
    );
}

// The local Supabase owner can manage these guards without superuser rights.
// Keep foreign keys, ownership checks and all other triggers active.
const historyGuards = Object.entries({
  event_days: "event_days_schedule",
  package_versions: "package_versions_immutable",
  service_versions: "service_versions_immutable",
  venue_versions: "venue_versions_immutable",
  booking_quotations: "booking_quotations_history",
  event_days_quotations: "event_days_quotations_history",
  event_days_quotations_items: "event_days_quotations_items_history",
  event_days_quotation_reviews: "event_days_quotation_reviews_history",
  booking_payments: "booking_payments_history",
  booking_quotation_credits: "booking_quotation_credits_history",
  inquiry_event_briefs: "inquiry_event_briefs_confirm_day",
} satisfies Partial<Record<keyof DB, string>>);

async function pauseHistoryGuards(db: SeedDb) {
  // Hold the same locks as ALTER TABLE until commit. Readers can continue,
  // but concurrent writers cannot slip between disabling and restoring a guard.
  const tables = historyGuards.map(([table]) => sql.id("public", table));

  await sql`lock table ${sql.join(tables)} in share row exclusive mode`.execute(
    db,
  );
  const { rows } = await sql<{ table_name: string; tgname: string }>`
    select c.relname as table_name, t.tgname from pg_trigger t
    join pg_class c on c.oid=t.tgrelid
    where c.relnamespace='public'::regnamespace and not t.tgisinternal
      and t.tgenabled='O'`.execute(db);

  for (const [table, trigger] of historyGuards) {
    if (!rows.some((r) => r.table_name === table && r.tgname === trigger))
      throw new Error(`Unexpected seed history guard state: ${trigger}`);

    await sql`alter table public.${sql.id(table)} disable trigger ${sql.id(trigger)}`.execute(
      db,
    );
  }
}

export async function refreshSeedDates(
  db: SeedDb,
  generate: () => Promise<void>,
) {
  // PostgreSQL resolves the unqualified seed writes to transaction-local copies.
  // Explicit public.* targets below are the only persisted changes in this pass.
  for (const table of [
    ...Object.keys(dates),
    "event_days",
    "package_version_services",
    "package_version_venues",
  ]) {
    await sql`create temporary table ${sql.id(table)} (like public.${sql.id(table)}
    including defaults including indexes) on commit drop`.execute(db);
  }

  // Fail closed if a future fixture writer uses a table that is missing here.
  // Built-in functions remain available through pg_catalog.
  await sql`set local search_path to pg_temp`.execute(db);
  await generate();

  await sql`set local search_path to pg_catalog, public, pg_temp`.execute(db);
  // Earlier fixture writes may have queued this constraint on event_days.
  // Flush it before ALTER TABLE, then preserve its deferred behavior while the
  // calendar and related request snapshots are refreshed together.
  await sql`set constraints public.invalidate_pending_edit_day immediate`.execute(
    db,
  );
  await sql`set constraints public.invalidate_pending_edit_day deferred`.execute(
    db,
  );
  await pauseHistoryGuards(db);
  await updateDays(db);

  for (const [
    table,
    { key, dates: fields, extra = [], where },
  ] of Object.entries(dates)) {
    const match = key.map((k) => sql`t.${sql.id(k)}=s.${sql.id(k)}`);

    const updates = fields.map((k) => sql`${sql.id(k)}=s.${sql.id(k)}`);

    const changed = fields.map(
      (k) => sql`t.${sql.id(k)} is distinct from s.${sql.id(k)}`,
    );

    // Dates can move even when the inquiry was submitted at the same time.
    if (table === "event_days_quotations")
      changed.push(
        sql`t.day_snapshot->'eventDate' is distinct from s.day_snapshot->'eventDate'`,
      );

    if (table === "messages")
      changed.push(
        sql`s.body ~ '[0-9]{4}-[0-9]{2}-[0-9]{2}' and t.body<>s.body`,
      );

    if (table === "event_day_change_requests")
      changed.push(
        sql`t.kind='reschedule' and s.kind='reschedule' and t.payload->'proposedDate' is distinct from s.payload->'proposedDate'`,
      );

    if (table === "notifications")
      changed.push(sql`t.payload is distinct from s.payload`);

    await sql`update public.${sql.id(table)} t set ${sql.join([...updates, ...extra])}
      from pg_temp.${sql.id(table)} s where ${sql.join(match, sql` and `)}
       and (${sql.join(changed, sql` or `)})
       ${where ? sql`and (${where})` : sql``}`.execute(db);
  }

  // ALTER TABLE cannot run with pending events for this constraint trigger.
  // Flush after all related rows are refreshed, then restore its default mode.
  await sql`set constraints public.invalidate_pending_edit_day immediate`.execute(
    db,
  );
  await sql`set constraints public.invalidate_pending_edit_day deferred`.execute(
    db,
  );

  // An error anywhere above rolls back the ALTERs with all the seed writes.
  for (const [table, trigger] of historyGuards)
    await sql`alter table public.${sql.id(table)} enable trigger ${sql.id(trigger)}`.execute(
      db,
    );
}
