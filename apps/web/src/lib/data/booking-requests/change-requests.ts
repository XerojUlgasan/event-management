import type { ReplacementSelections } from "@event-management/contracts/inquiry-workflow";
import type { DayChangeRequest } from "@event-management/contracts/booking-requests";
import type { BookingRequest } from "./requests";
import { request } from "../../http/request";

export type { DayChangeRequest };

type RequestList = { requests: DayChangeRequest[] };

type RequestResult = { request: DayChangeRequest };

export async function listMyChangeRequests() {
  const result = await request<RequestList>(
    "/booking-requests/mine/change-requests",
  );

  return result.requests;
}

export async function requestDayChange(
  bookingId: string,
  dayId: string,
  input: Pick<DayChangeRequest, "kind" | "proposedDate">,
) {
  const result = await request<RequestResult>(
    `/booking-requests/${encodeURIComponent(bookingId)}/days/${encodeURIComponent(dayId)}/change-requests`,
    input,
  );

  return result.request;
}

export async function changeRequestedDay(
  booking: BookingRequest,
  dayId: string,
  input: Pick<DayChangeRequest, "kind" | "proposedDate">,
) {
  const result = await request<{ bookingRequest: BookingRequest }>(
    `/booking-requests/${encodeURIComponent(booking.id)}/days/${encodeURIComponent(dayId)}/requested-change`,
    { ...input, expectedUpdatedAt: booking.updatedAt },
  );

  return result.bookingRequest;
}

function organizerRequests(slug: string) {
  return `/organizers/${encodeURIComponent(slug)}/change-requests`;
}

export async function listOrganizerChangeRequests(slug: string) {
  const result = await request<RequestList>(organizerRequests(slug));

  return result.requests;
}

export async function decideDayChange(
  slug: string,
  requestId: string,
  decision: "approve" | "decline",
  availabilityConfirmed?: boolean,
  selections?: ReplacementSelections,
  declineReason?: string,
) {
  const result = await request<RequestResult>(
    `${organizerRequests(slug)}/${encodeURIComponent(requestId)}/decision`,
    decision === "decline"
      ? { decision, declineReason }
      : { decision, availabilityConfirmed, selections },
  );

  return result.request;
}
