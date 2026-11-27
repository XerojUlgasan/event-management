import type { BookingRequest } from "../booking-requests/requests";
import { request } from "../../http/request";

export type AccountBooking = BookingRequest & {
  organizer: { slug: string; name: string };
  href: string;
};

export function getAccountBookings(cursor?: string) {
  const query = cursor ? `?${new URLSearchParams({ cursor })}` : "";

  return request<{
    bookingRequests: AccountBooking[];
    nextCursor: string | null;
  }>(`/account/bookings${query}`);
}
