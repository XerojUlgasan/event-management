import { organizerAllows } from "../../data/subscriptions/access.js";
import { subscriptionInactiveError } from "@event-management/contracts/subscription-status";
import { randomBytes } from "node:crypto";
import {
  staffTimelineActivitySchema,
  staffTimelineSchema,
  type StaffLinkAction,
  type StaffTimelineCompletion,
} from "@event-management/contracts/event-preparation";
import type { Kysely } from "kysely";
import { getAllowedWebOrigins } from "../../constants/http.js";
import {
  loadStaffTimelineActivities,
  selectPreparationBooking,
  selectStaffLinkDay,
  selectStaffTimelineActivities,
  selectStaffTimelineDay,
  type PreparationTarget,
} from "../../data/booking-requests/event-preparation.js";
import type { DB } from "../../db/types.js";
import { serviceError } from "../../utils/service-result.js";
import { completeTimelineActivity } from "./event-preparation.js";

const unavailable = serviceError("Staff link unavailable", 404);

const unconfigured = serviceError(
  "Staff links are temporarily unavailable",
  503,
);

function bearerToken(authorization: string | undefined) {
  return /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(authorization ?? "")?.[1];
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

    let token = day.staff_link_token;
    let url: URL | null = null;

    if (action === "delete") token = null;
    else {
      url = shareUrl();

      if (!url) return unconfigured;

      if (!token && action !== "create")
        return serviceError("Staff link changed. Reload and try again.", 409);

      if (action === "replace" || !token)
        token = randomBytes(32).toString("base64url");

      url.hash = token;
    }

    if (token !== day.staff_link_token)
      await trx
        .updateTable("event_days")
        .set({ staff_link_token: token })
        .where("id", "=", day.id)
        .where("booking_request_id", "=", booking.bookingId)
        .execute();

    return { url: url?.href ?? null };
  });
}

export async function readStaffTimeline(
  db: Kysely<DB>,
  authorization: string | undefined,
) {
  const token = bearerToken(authorization);

  if (!token) return unavailable;

  return db
    .transaction()
    .setIsolationLevel("repeatable read")
    .setAccessMode("read only")
    .execute(async (trx) => {
      const day = await selectStaffTimelineDay(trx, token).executeTakeFirst();

      if (!day) return unavailable;

      return staffTimelineSchema.parse({
        eventType: day.eventType,
        timeZone: day.timeZone,
        day: day.day,
        startsAt: day.starts_at.toISOString(),
        endsAt: day.ends_at.toISOString(),
        activities: await loadStaffTimelineActivities(trx, day.id),
      });
    });
}

export async function saveStaffTimelineCompletion(
  db: Kysely<DB>,
  authorization: string | undefined,
  action: StaffTimelineCompletion,
) {
  const token = bearerToken(authorization);

  if (!token) return unavailable;

  return db.transaction().execute(async (trx) => {
    const candidate = await selectStaffTimelineDay(trx, token)
      .forUpdate("b")
      .executeTakeFirst();

    if (!candidate) return unavailable;

    const booking = await trx
      .selectFrom("booking_requests")
      .select("organizer_id")
      .where("id", "=", candidate.bookingId)
      .executeTakeFirstOrThrow();

    if (!(await organizerAllows(trx, booking.organizer_id, "manage")))
      return {
        message: "This checklist is view-only right now.",
        status: 403 as const,
        code: subscriptionInactiveError,
      };

    // Lock in booking-then-day order and recheck the token after any rotation.
    const day = await selectStaffLinkDay(trx, candidate.bookingId, candidate.id)
      .where("staff_link_token", "=", token)
      .forUpdate()
      .executeTakeFirst();

    if (!day) return unavailable;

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
