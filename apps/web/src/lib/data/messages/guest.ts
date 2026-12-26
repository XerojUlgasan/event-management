import type { GuestChatStatus } from "@event-management/contracts/guest-chat";
import { request } from "../../http/request";
import {
  messagePayload,
  type ChatConversation,
  type ChatMessage,
} from "./conversations";

export type GuestState = GuestChatStatus;

export type GuestThread = {
  conversation: ChatConversation;
  messages: ChatMessage[];
  nextCursor: string | null;
  guest: GuestState;
};

export const startGuestChat = (organizerSlug: string, resumeOnly = false) =>
  request<GuestThread>("/guest/conversation", {
    organizerSlug,
    ...(resumeOnly ? { resumeOnly } : {}),
  });

export const getGuestChat = (id: string, cursor?: string) =>
  request<GuestThread>(
    `/guest/conversations/${encodeURIComponent(id)}${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`,
  );

export const sendGuestMessage = (
  id: string,
  body: string,
  requestId: string,
  images: File[] = [],
) =>
  request<{
    message: ChatMessage;
    assistantMessage: ChatMessage | null;
    assistantError: string | null;
    guest: GuestState;
  }>(
    `/guest/conversations/${encodeURIComponent(id)}/messages`,
    messagePayload(body, images, { requestId }),
  );

export const claimGuestChat = (id: string) =>
  request<{ conversationId: string; organizerSlug: string }>(
    `/guest/conversations/${encodeURIComponent(id)}/claim`,
    {},
  );

export const retryGuestMessageProcessing = (id: string, messageId: string) =>
  request<{ message: ChatMessage }>(
    `/guest/conversations/${encodeURIComponent(id)}/messages/${encodeURIComponent(messageId)}/retry`,
    {},
  );
