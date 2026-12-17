import type { ReviewedBookingService } from "@event-management/contracts/booking-draft";
import type {
  BookingStatus,
  CustomerBookingFilters,
  CustomerBookingOptions,
  BookingRequest,
  CreateBookingRequestInput,
} from "@event-management/contracts/booking-requests";
import type { ServicePricing } from "@event-management/contracts/catalog";
import { request } from "../../http/request";
import { organizerInquiryRequest } from "./organizer-operations";

export type {
  BookingStatus,
  BookingRequest,
  BookingEventDay,
  CreateBookingRequestInput,
} from "@event-management/contracts/booking-requests";

export type BookingService = ReviewedBookingService;

export type BookingRequestFilters = {
  status?: BookingStatus;
  preferredDate?: string;
  cursor?: string;
  limit?: number;
};

export const createBookingRequest = (body: CreateBookingRequestInput) =>
  request<{ bookingRequest: BookingRequest }>("/booking-requests", body);

export function getMyBookingRequests(
  cursor?: string,
  filters: CustomerBookingFilters = {},
  includeFilterOptions = false,
) {
  const query = new URLSearchParams();

  if (cursor) query.set("cursor", cursor);

  if (includeFilterOptions) query.set("includeFilterOptions", "true");

  for (const [name, value] of Object.entries(filters)) {
    if (value) query.set(name, value);
  }

  return request<{
    bookingRequests: BookingRequest[];
    nextCursor: string | null;
    filterOptions?: CustomerBookingOptions;
  }>(`/booking-requests/mine${query.size ? `?${query}` : ""}`);
}

export const getMyBookingRequest = (id: string) =>
  request<{ bookingRequest: BookingRequest }>(
    `/booking-requests/${encodeURIComponent(id)}`,
  );

export const getAdminBookingRequest = (id: string) =>
  request<{ bookingRequest: BookingRequest }>(
    `/admin/booking-requests/${encodeURIComponent(id)}`,
  );

export const getAdminBookingRequestsPage = (filters: BookingRequestFilters) => {
  const query = new URLSearchParams();

  if (filters.limit) query.set("limit", String(filters.limit));

  if (filters.status) query.set("status", filters.status);

  if (filters.preferredDate) query.set("preferredDate", filters.preferredDate);

  if (filters.cursor) query.set("cursor", filters.cursor);

  return request<{
    bookingRequests: BookingRequest[];
    nextCursor: string | null;
  }>(`/admin/booking-requests?${query}`);
};

export const getBookingRequestCalendar = (
  month: string,
  status?: BookingStatus,
) => {
  const query = new URLSearchParams({ month });

  if (status) query.set("status", status);

  return request<{ dailyCounts: { preferredDate: string; count: number }[] }>(
    `/admin/booking-requests/calendar?${query}`,
  );
};

export const updateBookingRequestStatus = (
  id: string,
  status: BookingStatus,
  reason?: string,
) =>
  request<{ bookingRequest: BookingRequest }>(
    `/admin/booking-requests/${encodeURIComponent(id)}/status`,
    { status, ...(reason ? { reason } : {}) },
    undefined,
    "PATCH",
  );

export const cancelMyBookingRequest = (id: string, reason: string) =>
  request<{ bookingRequest: BookingRequest }>(
    `/booking-requests/${encodeURIComponent(id)}/cancel`,
    { reason },
    undefined,
    "PATCH",
  );

export const updateRequestedDayTimes = (
  id: string,
  date: string,
  body: { startsAt: string; endsAt: string; expectedUpdatedAt: string },
) =>
  request<{ bookingRequest: BookingRequest }>(
    `/booking-requests/${encodeURIComponent(id)}/requested-days/${encodeURIComponent(date)}/times`,
    body,
    undefined,
    "PATCH",
  );

export type BookingStatusHistoryEntry = {
  id: string;
  status: BookingStatus;
  reason: string | null;
  changedBy: string;
  createdAt: string;
};

type BookingStatusHistoryPage = {
  history: BookingStatusHistoryEntry[];
  nextCursor: string | null;
};

export const getBookingStatusHistory = (
  id: string,
  admin: boolean,
  cursor?: string,
) =>
  request<BookingStatusHistoryPage>(
    `${admin ? "/admin" : ""}/booking-requests/${encodeURIComponent(id)}/status-history${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`,
  );

export const getAdminBookingStatusHistory = (id: string, cursor?: string) => {
  const query = new URLSearchParams({ order: "newest" });

  if (cursor) query.set("cursor", cursor);

  return request<BookingStatusHistoryPage>(
    `/admin/booking-requests/${encodeURIComponent(id)}/status-history?${query}`,
  );
};

export type BookingAddonInput = {
  expectedBookingUpdatedAt: string;
  totalHours: number | null;
  pricing: ServicePricing;
};

export const addBookingAddon = (
  id: string,
  body: BookingAddonInput & { serviceId: string },
  organizerId?: string,
) =>
  organizerId
    ? organizerInquiryRequest<{ bookingRequest: BookingRequest }>(
        organizerId,
        id,
        "/addons",
        body,
      )
    : request<{ bookingRequest: BookingRequest }>(
        `/admin/booking-requests/${encodeURIComponent(id)}/addons`,
        body,
      );

export const updateBookingAddon = (
  id: string,
  addonId: string,
  body: BookingAddonInput,
  organizerId?: string,
) =>
  organizerId
    ? organizerInquiryRequest<{ bookingRequest: BookingRequest }>(
        organizerId,
        id,
        "/addons/" + encodeURIComponent(addonId),
        body,
        "PATCH",
      )
    : request<{ bookingRequest: BookingRequest }>(
        `/admin/booking-requests/${encodeURIComponent(id)}/addons/${encodeURIComponent(addonId)}`,
        body,
        undefined,
        "PATCH",
      );

export const removeBookingAddon = (
  id: string,
  addonId: string,
  expectedBookingUpdatedAt: string,
  organizerId?: string,
) =>
  organizerId
    ? organizerInquiryRequest<{ bookingRequest: BookingRequest }>(
        organizerId,
        id,
        "/addons/" + encodeURIComponent(addonId),
        { expectedBookingUpdatedAt },
        "DELETE",
      )
    : request<{ bookingRequest: BookingRequest }>(
        `/admin/booking-requests/${encodeURIComponent(id)}/addons/${encodeURIComponent(addonId)}`,
        { expectedBookingUpdatedAt },
        undefined,
        "DELETE",
      );
