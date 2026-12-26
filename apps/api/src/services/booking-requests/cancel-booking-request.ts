import { getInquiryTerminalState } from "../../data/inquiries/terminal-state.js";
import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import { addStatusHistoryData } from "../../data/booking-requests/add-status-history.js";
import { lockBookingRequestData } from "../../data/booking-requests/lock-booking-request.js";
import { updateBookingStatusData } from "../../data/booking-requests/update-booking-status.js";
import { createNotificationData } from "../../data/notifications/create-notification.js";
import { error } from "./booking-request-rules.js";
import { bookingRequestDtos } from "./booking-request-response.js";
import { cancelScheduledEventDaysService } from "./cancel-scheduled-event-days.js";

export async function cancelBookingRequestService(
  db: Kysely<DB>,
  id: string,
  customerId: string,
  reason: string,
) {
  return db.transaction().execute(async (trx) => {
    const row = await lockBookingRequestData(trx, id);

    if (!row || row.customer_id !== customerId)
      return error("Booking request not found", 404);

    if (await getInquiryTerminalState(trx, row))
      return error("Invalid status transition", 409);

    await cancelScheduledEventDaysService(trx, id);
    const updated = await updateBookingStatusData(trx, id, "cancelled");
    const event = await addStatusHistoryData(
      trx,
      id,
      "cancelled",
      customerId,
      reason || null,
    );
    await createNotificationData(
      trx,
      { role: "admin", organizerId: row.organizer_id },
      event.id,
      {
        type: "booking_cancelled_by_customer",
        payload: { bookingRequestId: id, organizerId: row.organizer_id },
      },
    );

    return (await bookingRequestDtos(trx, [updated]))[0]!;
  });
}
