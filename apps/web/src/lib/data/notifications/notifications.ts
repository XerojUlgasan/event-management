import { notificationPageSchema } from "@event-management/contracts/notifications";
import { realtimeTokenResponseSchema } from "@event-management/contracts/realtime-events";
import { request } from "../../http/request";

export async function getNotifications(
  cursor?: string,
  { includeQuotationDetails = false } = {},
) {
  const query = new URLSearchParams({ includeBookingDetails: "1" });

  if (cursor) query.set("cursor", cursor);

  if (includeQuotationDetails) query.set("includeQuotationDetails", "1");

  return notificationPageSchema.parse(
    await request<unknown>(`/notifications?${query}`),
  );
}

export const markNotificationRead = (id: string) =>
  request<void>(`/notifications/${encodeURIComponent(id)}/read`, {});

export const getNotificationRealtimeToken = async () =>
  realtimeTokenResponseSchema.parse(
    await request<unknown>("/auth/realtime-token", { scope: "notifications" }),
  );
