import type {
  EventPreparation,
  PreparationAction,
} from "@event-management/contracts/event-preparation";
import { organizerInquiryRequest } from "./organizer-operations";

export function getEventPreparation(organizerId: string, bookingId: string) {
  return organizerInquiryRequest<EventPreparation>(
    organizerId,
    bookingId,
    "/preparation",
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
