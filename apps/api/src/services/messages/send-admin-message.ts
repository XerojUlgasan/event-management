import { serializeMessageRequest } from "./serialize-message-request.js";
import {
  prepareMessageImages,
  cleanupMessageImages,
  type CheckedMessageImage,
} from "./prepare-message-images.js";
import type { InquiryReply } from "@event-management/contracts/inquiry-desk";
import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import { createMessageData } from "../../data/messages/create-message.js";
import { findConversationData } from "../../data/messages/find-conversation.js";

import { messageDto, type MessageDto } from "./message-response.js";

export type SendAdminMessageResult =
  | {
      kind: "ok";
      message: MessageDto;
    }
  | { kind: "not-found" };

async function performSend(
  db: Kysely<DB>,
  id: string,
  senderId: string,
  body: string,
  requestId?: string,
  imageFiles: CheckedMessageImage[] = [],
  abortSignal?: AbortSignal,
  organizerId?: string,
  storefrontOnly = false,
  inquiryReply?: InquiryReply,
): Promise<SendAdminMessageResult> {
  const conversation = await findConversationData(
    db,
    id,
    organizerId,
    storefrontOnly,
  );

  if (!conversation)
    return { kind: "not-found" };

  let images: Awaited<ReturnType<typeof prepareMessageImages>> = [];

  try {
    const replay = await createMessageData(
      db,
      id,
      senderId,
      "admin",
      body,
      requestId,
      [],
      imageFiles.map((image) => image.contentHash),
      true,
      organizerId,
      storefrontOnly,
      inquiryReply,
    );

    images = replay
      ? []
      : await prepareMessageImages(id, imageFiles, abortSignal);
    const saved =
      replay ??
      (await createMessageData(
        db,
        conversation.id,
        senderId,
        "admin",
        body,
        requestId,
        images,
        undefined,
        false,
        organizerId,
        storefrontOnly,
        inquiryReply,
      ));

    if (!saved) throw new Error("Message persistence failed");

    if (saved.replayed && images.length) await cleanupMessageImages(images);

    return {
      kind: "ok",
      message: messageDto(saved.message),
    };
  } catch (error) {
    await cleanupMessageImages(images);

    if (error instanceof Error && error.message === "Conversation not found")
      return { kind: "not-found" };

    throw error;
  }
}

export function sendAdminMessageService(
  ...args: Parameters<typeof performSend>
) {
  return serializeMessageRequest(args[4], () => performSend(...args));
}
