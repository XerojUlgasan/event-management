import type { CustomerEventPreparation } from "@event-management/contracts/event-preparation";
import type { ChatMessage as PersistedChatMessage } from "@event-management/contracts/messages";
import { request } from "../../http/request";

export type ChatMessage = Pick<
  PersistedChatMessage,
  | "id"
  | "body"
  | "quotationId"
  | "eventDayId"
  | "inquiryMilestone"
  | "sharedCatalog"
  | "senderId"
  | "senderRole"
  | "senderName"
  | "createdAt"
  | "readAt"
> &
  Partial<Pick<PersistedChatMessage, "images" | "processing">> & {
    pendingFiles?: File[];
  };

export type ChatConversation = {
  id: string;
  organizerId: string | null;
  organizerSlug: string | null;
  organizerName: string | null;
  textOnly?: boolean;
  customerId: string | null;
  customerName: string;
  customerEmail: string | null;
  bookingRequestId: string | null;
  eventType: string | null;
  eventPreferredDate?: string | null;
  eventStartsAt: string | null;
  eventEndsAt: string | null;
  lastMessage: ChatMessage | null;
  unreadCount: number;
  updatedAt: string;
};

export type ChatThread = {
  conversation: ChatConversation;
  messages: ChatMessage[];
  nextCursor: string | null;
};

export function messagePayload(
  body: string,
  images: File[],
  fields: Record<string, string | undefined>,
) {
  if (!images.length) return { body, ...fields };

  const form = new FormData();
  form.set("body", body);

  for (const [key, value] of Object.entries(fields))
    if (value !== undefined) form.set(key, value);

  images.forEach((image) => form.append("images", image));

  return form;
}

const cursorQuery = (cursor?: string) =>
  cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";

export const getMyConversation = (organizerSlug?: string) => {
  const query = new URLSearchParams();

  if (organizerSlug) query.set("organizerSlug", organizerSlug);

  return request<ChatThread>(
    `/messages/conversation${query.size ? `?${query}` : ""}`,
  );
};

export async function getMyStorefrontConversation(organizerSlug: string) {
  const thread = await getMyConversation(organizerSlug);

  if (
    !thread.conversation.organizerId ||
    thread.conversation.organizerSlug !== organizerSlug
  )
    throw new Error("Unexpected storefront conversation.");

  return thread;
}

export const getMyStorefrontDefaultConversation = (organizerSlug: string) =>
  request<{ conversationId: string | null }>(
    `/messages/storefront-default-conversation?organizerSlug=${encodeURIComponent(organizerSlug)}`,
  );

export const createMyConversation = () =>
  request<ChatThread>("/messages/conversations", {});

export const createMyStorefrontConversation = (organizerSlug: string) =>
  request<ChatThread>("/messages/conversations", {
    organizerSlug,
  });

export const getMyConversations = (
  cursor?: string,
  bookingRequestId?: string,
) => {
  const query = new URLSearchParams();

  if (cursor) query.set("cursor", cursor);

  if (bookingRequestId) query.set("bookingRequestId", bookingRequestId);

  return request<{
    conversations: ChatConversation[];
    nextCursor: string | null;
  }>(`/messages/conversations${query.size ? `?${query}` : ""}`);
};

export const getMyLatestBookingDraft = async () => {
  const { latestBookingDraft } = await request<{
    latestBookingDraft: {
      conversationId: string;
      eventType: string | null;
    } | null;
  }>("/messages/conversations?includeLatestBookingDraft=1&limit=1");

  if (latestBookingDraft === undefined)
    throw new Error("The booking draft projection is unavailable.");

  return latestBookingDraft;
};

export const getMyConversationById = (id: string, cursor?: string) =>
  request<ChatThread>(
    `/messages/conversations/${encodeURIComponent(id)}${cursorQuery(cursor)}`,
  );

export const getMyConversationPreparation = (id: string) =>
  request<CustomerEventPreparation | null>(
    `/messages/conversations/${encodeURIComponent(id)}/preparation`,
  );

export const sendMyMessage = (
  body: string,
  conversationId?: string,
  requestId?: string,
  images: File[] = [],
) =>
  request<{
    message: ChatMessage;
  }>(
    "/messages/conversation/messages",
    messagePayload(body, images, {
      conversationId,
      requestId,
    }),
  );

export const getAdminConversations = (cursor?: string) =>
  request<{ conversations: ChatConversation[]; nextCursor: string | null }>(
    `/admin/conversations${cursorQuery(cursor)}`,
  );

export const getAdminConversation = (id: string, cursor?: string) =>
  request<ChatThread>(
    `/admin/conversations/${encodeURIComponent(id)}${cursorQuery(cursor)}`,
  );

export const sendAdminMessage = (
  id: string,
  body: string,
  requestId: string,
  images: File[] = [],
) =>
  request<{
    message: ChatMessage;
  }>(
    `/admin/conversations/${encodeURIComponent(id)}/messages`,
    messagePayload(body, images, { requestId }),
  );

export const retryMyMessageProcessing = (id: string, messageId: string) =>
  request<{ message: ChatMessage }>(
    `/messages/conversations/${encodeURIComponent(id)}/messages/${encodeURIComponent(messageId)}/retry`,
    {},
  );

export const retryAdminMessageProcessing = (id: string, messageId: string) =>
  request<{ message: ChatMessage }>(
    `/admin/conversations/${encodeURIComponent(id)}/messages/${encodeURIComponent(messageId)}/retry`,
    {},
  );

export const getRealtimeToken = (conversationId: string) =>
  request<{ token: string; expiresAt: string }>("/auth/realtime-token", {
    conversationId,
  });

export const markConversationRead = (
  id: string,
  messageId: string,
  admin: boolean,
) =>
  request<void>(
    `${admin ? "/admin" : "/messages"}/conversations/${encodeURIComponent(id)}/read`,
    { messageId },
  );
