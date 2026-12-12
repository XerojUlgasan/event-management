import type { Kysely, Selectable, Transaction } from "kysely";
import type { DB, EventDays } from "../../db/types.js";

export type Database = Kysely<DB> | Transaction<DB>;

export type DayRow = Pick<
  Selectable<EventDays>,
  "id" | "booking_request_id" | "status" | "replacement_event_day_id"
> & {
  starts_at: Date;
  ends_at: Date;
  event_type: string;
  time_zone: string;
  booking_reference: string;
  package_name: string | null;
  day: string;
  booking_status: string;
};
