import { sql, type Kysely } from "kysely";
import type { DB } from "../../db/types.js";

type DueReminder = {
  organizer_id: string;
  expires_at: Date;
  kind: "week" | "day" | "expired" | "grace_ending";
  id: string;
};

// The one reminder each subscription is due now. Each lasts until the next one,
// and the id changes with the expiry date, so a renewal drops the old ones.
function dueReminders(now?: Date) {
  const at = now ? sql`${now}::timestamptz` : sql`now()`;

  return sql<DueReminder>`
    select organizer_id, expires_at, kind,
      md5(concat_ws(':', organizer_id, kind, extract(epoch from expires_at)))::uuid as id
    from (
      select organizer_id, expires_at, case
        when ${at} >= expires_at + interval '168 hours' then null
        when ${at} >= expires_at + interval '144 hours' then 'grace_ending'
        when ${at} >= expires_at then 'expired'
        when ${at} >= expires_at - interval '24 hours' then 'day'
        when ${at} >= expires_at - interval '168 hours' then 'week'
      end as kind
      from organizer_subscriptions
      where expires_at is not null
    ) as moments
    where kind is not null`;
}

export async function listUnsentSubscriptionRemindersData(
  db: Kysely<DB>,
  now?: Date,
) {
  const { rows } = await sql<DueReminder>`
    select * from (${dueReminders(now)}) as due
    where not exists (
      select 1 from notifications
      where notifications.organizer_id = due.organizer_id
        and notifications.type = 'subscription_reminder'
        and notifications.source_event_id = due.id
    )`.execute(db);

  return rows;
}

export async function isSubscriptionReminderDueData(
  db: Kysely<DB>,
  organizerId: string,
  id: string,
) {
  const { rows } = await sql`
    select 1 from (${dueReminders()}) as due
    where organizer_id = ${organizerId}::uuid and id = ${id}::uuid`.execute(db);

  return rows.length > 0;
}
