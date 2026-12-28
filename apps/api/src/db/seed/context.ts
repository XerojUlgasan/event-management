import { config } from "../../env.js";
import { createHash } from "node:crypto";
import type { Insertable, Transaction } from "kysely";
import type { DB } from "../types.js";

export type SeedDb = Transaction<DB>;

/** Stable UUID for a seed key. Keep the key when fixture data changes. */
export function scenarioId(key: string) {
  const bytes = createHash("sha256")
    .update(`clemora-scenario-v1:${key}`)
    .digest()
    .subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString("hex");

  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function seedClock() {
  const value = config.SEED_CLOCK;

  if (!value) return new Date();

  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)) {
    throw new Error(
      "SEED_CLOCK must be an ISO UTC timestamp, for example 2026-10-31T00:00:00Z",
    );
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime()))
    throw new Error("SEED_CLOCK is not a valid date");

  return date;
}

export function addUtcDays(date: Date, days: number) {
  const next = new Date(date.getTime());
  next.setUTCDate(next.getUTCDate() + days);

  return next.toISOString().slice(0, 10);
}

/** 09:00–18:00 in Asia/Manila, stored as timestamptz. */
export function manilaInterval(day: string) {
  return {
    day,
    startsAt: new Date(`${day}T01:00:00.000Z`),
    endsAt: new Date(`${day}T10:00:00.000Z`),
  };
}

type SeedTableWithId = {
  [K in keyof DB]: "id" extends keyof DB[K] ? K : never;
}[keyof DB];

export async function insertIfNew<T extends SeedTableWithId>(
  db: SeedDb,
  table: T,
  values: Insertable<DB[T]>,
) {
  const inserted = await db
    .insertInto(table)
    .values(values)
    .onConflict((conflict) => conflict.column("id").doNothing())
    .returning("id")
    .executeTakeFirst();

  return inserted !== undefined;
}
