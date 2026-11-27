import type { AiHandoff } from "@event-management/contracts/ai-handoff";
import { realtimeTokenResponseSchema } from "@event-management/contracts/realtime-events";
import { request } from "../../http/request";

type PersistedChatMessage =
  import("@event-management/contracts/messages").ChatMessage;

export type ChatMessage = Omit<
  PersistedChatMessage,
  "replyToMessageId" | "images" | "processing"
> &
  Partial<
    Pick<PersistedChatMessage, "replyToMessageId" | "images" | "processing">
  > & {
    pendingFiles?: File[];
    reviewMessageId?: string;
  };

export type ChatConversation = {
  id: string;
  customerId: string | null;
  customerName: string;
  customerEmail: string | null;
  packageId: string | null;
  packageName: string | null;
  bookingRequestId: string | null;
  bookingRequestReference: string | null;
  eventType: string | null;
  eventPreferredDate?: string | null;
  eventStartsAt: string | null;
  eventEndsAt: string | null;
  guestCount: number | null;
  aiEnabled: boolean;
  aiReplyPending?: boolean;
  aiVersion: number;
  aiHandoff?: AiHandoff | null;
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

export const getMyConversation = () =>
  request<ChatThread>("/messages/conversation");

export const createMyConversation = () =>
  request<ChatThread>("/messages/conversations", {});

export const getMyConversations = (cursor?: string, reference?: string) => {
  const query = new URLSearchParams();

  if (cursor) query.set("cursor", cursor);

  if (reference) query.set("reference", reference);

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

export const sendMyMessage = (
  body: string,
  conversationId?: string,
  requestId?: string,
  images: File[] = [],
  reviewMessageId?: string,
) =>
  request<{
    message: ChatMessage;
    assistantMessage: ChatMessage | null;
    assistantError: string | null;
  }>(
    "/messages/conversation/messages",
    messagePayload(body, images, {
      conversationId,
      requestId,
      reviewMessageId,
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

export const getAdminConversationMemory = (id: string) =>
  request<{ markdown: string | null }>(
    `/admin/conversations/${encodeURIComponent(id)}/memory`,
  );

export const sendAdminMessage = (
  id: string,
  body: string,
  requestId: string,
  images: File[] = [],
) =>
  request<{
    message: ChatMessage;
    aiEnabled: boolean;
    aiVersion: number;
    aiHandoff: AiHandoff | null;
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

export const updateAdminConversationAi = (
  id: string,
  aiEnabled: boolean,
  expectedAiVersion: number,
) =>
  request<{
    aiEnabled: boolean;
    aiVersion: number;
    aiHandoff: AiHandoff | null;
  }>(
    `/admin/conversations/${encodeURIComponent(id)}/ai`,
    { aiEnabled, expectedAiVersion },
    undefined,
    "PATCH",
  );

export const getRealtimeToken = async (conversationId: string) =>
  realtimeTokenResponseSchema.parse(
    await request<unknown>("/auth/realtime-token", { conversationId }),
  );

export const markConversationRead = (
  id: string,
  messageId: string,
  admin: boolean,
) =>
  request<void>(
    `${admin ? "/admin" : "/messages"}/conversations/${encodeURIComponent(id)}/read`,
    { messageId },
  );
