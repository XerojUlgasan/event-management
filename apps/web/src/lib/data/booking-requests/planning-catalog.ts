import type { OrganizerCatalog } from "@event-management/contracts/organizer-catalog";
import { request } from "../../http/request";

export const getBookingPlanningCatalog = (bookingId: string) =>
  request<OrganizerCatalog>(
    `/booking-requests/${encodeURIComponent(bookingId)}/planning-catalog`,
  );
