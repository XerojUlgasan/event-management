import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import {
  staffTimelineActivitySchema,
  staffTimelineSchema,
  type StaffLinkAction,
  type StaffTimelineCompletion,
} from "@event-management/contracts/event-preparation";
import type { Kysely, Transaction } from "kysely";
import { getAllowedWebOrigins } from "../../constants/http.js";
import {
  loadStaffTimelineActivities,
  selectPreparationBooking,
  selectStaffLinkDay,
  selectStaffTimelineActivities,
  selectStaffTimelineBooking,
  type PreparationTarget,
} from "../../data/booking-requests/event-preparation.js";
import type { DB } from "../../db/types.js";
import { config } from "../../env.js";
import { serviceError } from "../../utils/service-result.js";
import { completeTimelineActivity } from "./event-preparation.js";

const unavailable = serviceError("Staff link unavailable", 404);

const unconfigured = serviceError(
  "Staff links are temporarily unavailable",
  503,
);

function signingSecret() {
  const secret = config.STAFF_TIMELINE_SIGNING_SECRET?.trim();

  return secret && Buffer.byteLength(secret) >= 32 ? secret : null;
}

function sign(secret: string, eventDayId: string, nonce: string) {
  return createHmac("sha256", secret)
    .update(`staff-timeline:v1:${eventDayId}:${nonce}`)
    .digest("base64url");
}

function shareUrl() {
  const origin = URL.parse(getAllowedWebOrigins()[0] ?? "");

  return origin && ["https:", "http:"].includes(origin.protocol)
    ? new URL("/staff-timeline", origin.origin)
    : null;
}

export function manageStaffLink(
  db: Kysely<DB>,
  target: PreparationTarget,
  eventDayId: string,
  action: StaffLinkAction,
) {
  return db.transaction().execute(async (trx) => {
    const booking = await selectPreparationBooking(trx, target)
      .forUpdate("b")
      .executeTakeFirst();

    if (!booking) return serviceError("Confirmed booking not found", 404);

    const day = await selectStaffLinkDay(trx, booking.bookingId, eventDayId)
      .forUpdate()
      .executeTakeFirst();

    if (!day) return serviceError("Scheduled event day not found", 404);

    let nonce = day.staff_link_nonce;
    const secret = signingSecret();
    const url = shareUrl();

    if (action === "delete") nonce = null;
    else {
      if (!secret || !url) return unconfigured;

      if (!nonce && action !== "create")
        return serviceError("Staff link changed. Reload and try again.", 409);

      nonce = action === "replace" || !nonce ? randomUUID() : nonce;
      url.hash = `${day.id}.${sign(secret, day.id, nonce)}`;
    }

    if (nonce !== day.staff_link_nonce)
      await trx
        .updateTable("event_days")
        .set({ staff_link_nonce: nonce })
        .where("id", "=", day.id)
        .where("booking_request_id", "=", booking.bookingId)
        .execute();

    return { url: nonce && url ? url.href : null };
  });
}

async function authorizeStaffLink(
  trx: Transaction<DB>,
  authorization: string | undefined,
  lock: boolean,
) {
  const secret = signingSecret();
  const token =
    /^Bearer ([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\.([\w-]{43})$/i.exec(
      authorization ?? "",
    );

  if (!token || !secret) return null;

  const eventDayId = token[1].toLowerCase();
  const signature = token[2];

  const matches = (nonce: string | null | undefined) =>
    nonce &&
    timingSafeEqual(
      Buffer.from(signature),
      Buffer.from(sign(secret, eventDayId, nonce)),
    );

  // Reject unavailable links before taking locks that also guard organizer writes.
  if (lock) {
    const candidate = await trx
      .selectFrom("event_days")
      .select("staff_link_nonce")
      .where("id", "=", eventDayId)
      .where("status", "=", "scheduled")
      .executeTakeFirst();

    if (!matches(candidate?.staff_link_nonce)) return null;
  }

  const bookingQuery = selectStaffTimelineBooking(trx, eventDayId);
  const booking = await (
    lock ? bookingQuery.forUpdate("b") : bookingQuery
  ).executeTakeFirst();

  if (!booking) return null;

  const dayQuery = selectStaffLinkDay(trx, booking.bookingId, eventDayId);
  const day = await (lock ? dayQuery.forUpdate() : dayQuery).executeTakeFirst();

  return day && matches(day.staff_link_nonce) ? { booking, day } : null;
}

export function readStaffTimeline(
  db: Kysely<DB>,
  authorization: string | undefined,
) {
  return db
    .transaction()
    .setIsolationLevel("repeatable read")
    .setAccessMode("read only")
    .execute(async (trx) => {
      const scope = await authorizeStaffLink(trx, authorization, false);

      if (!scope) return unavailable;

      const { booking, day } = scope;

      return staffTimelineSchema.parse({
        eventType: booking.eventType,
        timeZone: booking.timeZone,
        day: day.day,
        startsAt: day.starts_at.toISOString(),
        endsAt: day.ends_at.toISOString(),
        activities: await loadStaffTimelineActivities(trx, day.id),
      });
    });
}

export function saveStaffTimelineCompletion(
  db: Kysely<DB>,
  authorization: string | undefined,
  action: StaffTimelineCompletion,
) {
  return db.transaction().execute(async (trx) => {
    // Match the organizer and scheduling lock order. Verify the nonce after
    // taking the day lock so an already-open page cannot save after revocation.
    const scope = await authorizeStaffLink(trx, authorization, true);

    if (!scope) return unavailable;

    const { day } = scope;
    const activity = selectStaffTimelineActivities(trx, day.id).where(
      "item.id",
      "=",
      action.id,
    );
    const current = await activity.executeTakeFirst();

    if (!current) return serviceError("Timeline activity not found", 404);

    const error = await completeTimelineActivity(
      trx,
      day.id,
      { status: current.status, updated_at: current.updatedAt },
      action,
    );

    if (error) return error;

    const saved = await activity.executeTakeFirstOrThrow();

    return staffTimelineActivitySchema.parse({
      ...saved,
      scheduledAt: saved.scheduledAt.toISOString(),
      finishedAt: saved.finishedAt?.toISOString() ?? null,
      updatedAt: saved.updatedAt.toISOString(),
    });
  });
}
