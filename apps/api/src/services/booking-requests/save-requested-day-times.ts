import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import { type SaveRequestedDayTimesInput } from "../../controllers/booking-requests/schemas.js";
import { lockBookingRequestData } from "../../data/booking-requests/lock-booking-request.js";
import { listRequestedDaySchedulesData } from "../../data/booking-requests/list-requested-day-schedules.js";
import { refreshInquiryCheckStaleness } from "./inquiry-workflow.js";
import { recordDayQuotationReviews } from "../../data/booking-requests/inquiry-workflow-records.js";
import { updateRequestedDayTimesData } from "../../data/booking-requests/update-requested-days.js";
import { bookingRequestDtos } from "./booking-request-response.js";
import { error } from "./booking-request-rules.js";
import { requestedDayTimesError } from "./requested-day-times.js";

export async function saveRequestedDayTimesService(
  db: Kysely<DB>,
  id: string,
  date: string,
  customerId: string,
  input: SaveRequestedDayTimesInput,
) {
  return db.transaction().execute(async (trx) => {
    const row = await lockBookingRequestData(trx, id);

    if (!row || row.customer_id !== customerId)
      return error("Booking request not found", 404);

    const workflow = await trx
      .selectFrom("inquiry_workflows")
      .select("closed_at")
      .where("booking_request_id", "=", id)
      .where("organizer_id", "=", row.organizer_id)
      .executeTakeFirst();
    if (
      row.status === "cancelled" ||
      row.status === "declined" ||
      workflow?.closed_at
    )
      return error("This request is read-only", 409);

    if (row.revision !== input.expectedUpdatedAt)
      return error("Booking request changed. Refresh and try again", 409);

    const days = (await listRequestedDaySchedulesData(trx, [id])).get(id);

    const day = days?.find((day) => day.date === date);

    if (!day) return error("Requested day not found", 404);

    // Serialize against confirmation, quote delivery and other edits after the booking lock.
    const lockedDay = await trx
      .selectFrom("event_days")
      .select(["id", "starts_at", "ends_at"])
      .where("booking_request_id", "=", id)
      .where("id", "=", day.id)
      .where("status", "=", "requested")
      .forUpdate()
      .executeTakeFirst();
    if (!lockedDay) return error("Requested day not found", 404);

    const invalid = requestedDayTimesError(
      date,
      input.startsAt,
      input.endsAt,
      row.time_zone,
    );

    if (invalid) return error(invalid, 400);

    const previous = {
      date,
      startsAt: lockedDay.starts_at?.toISOString() ?? null,
      endsAt: lockedDay.ends_at?.toISOString() ?? null,
    };
    const current = {
      date,
      startsAt: new Date(input.startsAt).toISOString(),
      endsAt: new Date(input.endsAt).toISOString(),
    };
    if (
      previous.startsAt === current.startsAt &&
      previous.endsAt === current.endsAt
    )
      return (await bookingRequestDtos(trx, [row]))[0]!;

    const updated = await updateRequestedDayTimesData(trx, id, day.id, input);
    await recordDayQuotationReviews(trx, {
      bookingId: id,
      eventDayId: day.id,
      actorId: customerId,
      changes: [{ type: "schedule", previous, current }],
    });
    await refreshInquiryCheckStaleness(trx, id);

    return (await bookingRequestDtos(trx, [updated]))[0]!;
  });
}
