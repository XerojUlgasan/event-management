import type { BookingRequest } from "../booking-requests/requests";
import { request } from "../../http/request";
import type { ChatConversation, ChatThread } from "./conversations";

export type OrganizerInboxMembership = {
  id: string;
  slug: string;
  name: string;
};

const workspacePath = (slug: string) =>
  `/organizer-workspaces/${encodeURIComponent(slug)}`;

const conversationPath = (slug: string, id: string) =>
  `${workspacePath(slug)}/conversations/${encodeURIComponent(id)}`;

const cursorQuery = (cursor?: string) =>
  cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";

export const getOrganizerInbox = (slug: string, cursor?: string) =>
  request<{ conversations: ChatConversation[]; nextCursor: string | null }>(
    `${workspacePath(slug)}/conversations${cursorQuery(cursor)}`,
  );

export const getOrganizerConversation = (
  slug: string,
  id: string,
  cursor?: string,
) => request<ChatThread>(conversationPath(slug, id) + cursorQuery(cursor));

export const sendOrganizerReply = (
  slug: string,
  id: string,
  body: string,
  requestId: string,
) =>
  request<{ message: ChatThread["messages"][number] }>(
    `${conversationPath(slug, id)}/messages`,
    { body, requestId },
  );

export const getOrganizerInquiry = (slug: string, id: string) =>
  request<{ bookingRequest: BookingRequest }>(
    `${workspacePath(slug)}/inquiries/${encodeURIComponent(id)}`,
  );
