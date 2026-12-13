import type {
  EventPreparation,
  PreparationAction,
  StaffLinkAction,
  StaffLinkResult,
} from "@event-management/contracts/event-preparation";
import { organizerInquiryRequest } from "./organizer-operations";

export function getEventPreparation(organizerId: string, bookingId: string) {
  return organizerInquiryRequest<EventPreparation>(
    organizerId,
    bookingId,
    "/preparation",
  );
}

export function changeStaffLink(
  organizerId: string,
  bookingId: string,
  eventDayId: string,
  action: StaffLinkAction,
) {
  return organizerInquiryRequest<StaffLinkResult>(
    organizerId,
    bookingId,
    `/preparation/days/${encodeURIComponent(eventDayId)}/staff-link`,
    { action },
  );
}

export function saveEventPreparation(
  organizerId: string,
  bookingId: string,
  action: PreparationAction,
) {
  return organizerInquiryRequest<EventPreparation>(
    organizerId,
    bookingId,
    "/preparation",
    action,
  );
}
