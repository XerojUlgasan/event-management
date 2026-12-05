import { notificationPageSchema } from "@event-management/contracts/notifications";
import { request } from "../../http/request";

export async function getNotifications(
  cursor?: string,
  {
    includeQuotationDetails = false,
    organizerId,
  }: { includeQuotationDetails?: boolean; organizerId?: string } = {},
) {
  const query = new URLSearchParams({ includeBookingDetails: "1" });

  if (organizerId) query.set("organizerId", organizerId);

  if (cursor) query.set("cursor", cursor);

  if (includeQuotationDetails) query.set("includeQuotationDetails", "1");

  return notificationPageSchema.parse(
    await request<unknown>(`/notifications?${query}`),
  );
}

export const markNotificationRead = (id: string) =>
  request<void>(`/notifications/${encodeURIComponent(id)}/read`, {});

export const getNotificationRealtimeToken = () =>
  request<{ token: string; expiresAt: string }>("/auth/realtime-token", {
    scope: "notifications",
  });
