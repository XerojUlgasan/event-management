import type {
  DayChangeProposal,
  DayChangeRequest,
  RequestedVenueChange,
  EditDayInput,
} from "@event-management/contracts/booking-requests";
import { dayChangeDetailSchema } from "@event-management/contracts/booking-requests";
import type { BookingRequest } from "./requests";
import { request } from "../../http/request";

export type {
  DayChangeDetail,
  DayChangeRequest,
} from "@event-management/contracts/booking-requests";
export type { RequestedVenueChange } from "@event-management/contracts/booking-requests";

type RequestList = { requests: DayChangeRequest[] };

type RequestResult = { request: DayChangeRequest };

type ExistingDayChange = {
  kind: "cancel" | "reschedule";
  proposedDate: string | null;
  expectedUpdatedAt?: string;
};

export async function listMyChangeRequests() {
  const result = await request<RequestList>(
    "/booking-requests/mine/change-requests",
  );

  return result.requests;
}

function readRequestedDetail(
  result: { requests: unknown[] },
  requestId: string,
) {
  if (result.requests.length !== 1)
    throw new Error("Change request detail unavailable");

  const detail = dayChangeDetailSchema.parse(result.requests[0]);

  if (detail.id !== requestId)
    throw new Error("Change request detail unavailable");

  return detail;
}

export async function getMyChangeRequest(requestId: string) {
  const query = new URLSearchParams({ requestId });
  const result = await request<{ requests: unknown[] }>(
    `/booking-requests/mine/change-requests?${query}`,
  );

  return readRequestedDetail(result, requestId);
}

export async function requestDayChange(
  bookingId: string,
  dayId: string,
  input:
    | ExistingDayChange
    | EditDayInput
    | Extract<DayChangeProposal, { kind: "venue_change" | "service_change" }>,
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
  input:
    | ExistingDayChange
    | Omit<RequestedVenueChange, "expectedUpdatedAt">
    | EditDayInput,
) {
  const result = await request<{ bookingRequest: BookingRequest }>(
    `/booking-requests/${encodeURIComponent(booking.id)}/days/${encodeURIComponent(dayId)}/requested-change`,
    input.kind === "edit_day"
      ? input
      : { ...input, expectedUpdatedAt: booking.updatedAt },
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

export async function getOrganizerChangeRequest(
  slug: string,
  requestId: string,
) {
  const query = new URLSearchParams({ requestId });
  const result = await request<{ requests: unknown[] }>(
    `${organizerRequests(slug)}?${query}`,
  );

  return readRequestedDetail(result, requestId);
}

export async function decideDayChange(
  slug: string,
  requestId: string,
  input:
    | { decision: "approve"; availabilityConfirmed?: boolean }
    | { decision: "decline"; declineReason: string },
) {
  const result = await request<RequestResult>(
    `${organizerRequests(slug)}/${encodeURIComponent(requestId)}/decision`,
    input,
  );

  return result.request;
}
