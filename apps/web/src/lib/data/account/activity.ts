import type { OrganizerBooking } from "@event-management/contracts/organizers";
import type { BookingRequest } from "../booking-requests/requests";
import { request } from "../../http/request";

export type AccountBooking = OrganizerBooking<BookingRequest>;

export function getAccountBookings(cursor?: string) {
  const query = cursor ? `?${new URLSearchParams({ cursor })}` : "";

  return request<{
    bookingRequests: AccountBooking[];
    nextCursor: string | null;
  }>(`/account/bookings${query}`);
}
