import type { AiHandoff } from "@event-management/contracts/ai-handoff";
import type { CustomerEventPreparation } from "@event-management/contracts/event-preparation";
import type {
  ChatMessage as PersistedChatMessage,
  ConversationKind,
} from "@event-management/contracts/messages";
import { request } from "../../http/request";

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
  kind: ConversationKind;
  organizerId: string | null;
  organizerSlug: string | null;
  organizerName: string | null;
  isOrganizerAssistant?: boolean;
  textOnly?: boolean;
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

export const getMyConversation = (
  organizerSlug?: string,
  kind?: "storefront_direct",
) => {
  const query = new URLSearchParams();

  if (organizerSlug) query.set("organizerSlug", organizerSlug);

  if (kind) query.set("kind", kind);

  return request<ChatThread>(
    `/messages/conversation${query.size ? `?${query}` : ""}`,
  );
};

export async function getMyStorefrontConversation(organizerSlug: string) {
  const thread = await getMyConversation(organizerSlug, "storefront_direct");

  if (
    thread.conversation.kind !== "storefront_direct" ||
    thread.conversation.organizerSlug !== organizerSlug
  )
    throw new Error("Unexpected storefront conversation.");

  return thread;
}

export const getMyStorefrontDefaultConversation = (organizerSlug: string) =>
  request<{ conversationId: string | null }>(
    `/messages/storefront-default-conversation?organizerSlug=${encodeURIComponent(organizerSlug)}`,
  );

export const createMyConversation = (kind?: "salikha") =>
  request<ChatThread>("/messages/conversations", { kind });

export const createMyStorefrontConversation = (organizerSlug: string) =>
  request<ChatThread>("/messages/conversations", {
    kind: "storefront_direct",
    organizerSlug,
  });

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

export const getMyConversationPreparation = (id: string) =>
  request<CustomerEventPreparation | null>(
    `/messages/conversations/${encodeURIComponent(id)}/preparation`,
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
  answeredCustomerMessageId?: string,
) =>
  request<{
    message: ChatMessage;
    aiEnabled: boolean;
    aiVersion: number;
    aiHandoff: AiHandoff | null;
  }>(
    `/admin/conversations/${encodeURIComponent(id)}/messages`,
    messagePayload(body, images, { requestId, answeredCustomerMessageId }),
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
