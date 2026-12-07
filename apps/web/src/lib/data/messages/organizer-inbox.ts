import type { BookingRequest } from "../booking-requests/requests";
import { request } from "../../http/request";
import type { ChatConversation, ChatThread } from "./conversations";

export type OrganizerInboxMembership = {
  id: string;
  slug: string;
  name: string;
};

const workspacePath = (organizerId: string) =>
  `/organizer-workspaces/${encodeURIComponent(organizerId)}`;

const conversationPath = (organizerId: string, id: string) =>
  `${workspacePath(organizerId)}/conversations/${encodeURIComponent(id)}`;

const cursorQuery = (cursor?: string) =>
  cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";

export const getOrganizerInbox = (organizerId: string, cursor?: string) =>
  request<{ conversations: ChatConversation[]; nextCursor: string | null }>(
    `${workspacePath(organizerId)}/conversations${cursorQuery(cursor)}`,
  );

export const getOrganizerConversation = (
  organizerId: string,
  id: string,
  cursor?: string,
) =>
  request<ChatThread>(conversationPath(organizerId, id) + cursorQuery(cursor));

export const sendOrganizerReply = (
  organizerId: string,
  id: string,
  body: string,
  requestId: string,
  answeredCustomerMessageId?: string,
) =>
  request<{ message: ChatThread["messages"][number] }>(
    `${conversationPath(organizerId, id)}/messages`,
    { body, requestId, answeredCustomerMessageId },
  );

export const getOrganizerInquiry = (organizerId: string, id: string) =>
  request<{ bookingRequest: BookingRequest }>(
    `${workspacePath(organizerId)}/inquiries/${encodeURIComponent(id)}`,
  );
