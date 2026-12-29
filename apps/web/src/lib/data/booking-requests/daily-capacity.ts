import type { DailyCapacityStatus } from "@event-management/contracts/daily-capacity";
import { request } from "../../http/request";

export type { DailyCapacityStatus };

export function getVenueDailyCapacity(
  organizerId: string,
  venueId: string,
  date: string,
  bookingId?: string | null,
) {
  const query = new URLSearchParams({ date });

  if (bookingId) query.set("bookingId", bookingId);

  return request<DailyCapacityStatus>(
    `/organizer-operations/venues/${encodeURIComponent(venueId)}/daily-capacity?${query}`,
    undefined,
    undefined,
    undefined,
    { "X-Organizer-Id": organizerId },
  );
}
