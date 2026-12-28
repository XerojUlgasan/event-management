import { serializeMessageRequest } from "./serialize-message-request.js";
import {
  prepareMessageImages,
  cleanupMessageImages,
  type CheckedMessageImage,
} from "./prepare-message-images.js";
import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import { createMessageData } from "../../data/messages/create-message.js";
import { ensureConversationData } from "../../data/messages/ensure-conversation.js";
import { findConversationData } from "../../data/messages/find-conversation.js";

import { messageDto } from "./message-response.js";

export async function sendCustomerMessageService(
  db: Kysely<DB>,
  customerId: string,
  body: string,
  conversationId?: string,
  abortSignal?: AbortSignal,
  requestId?: string,
  imageFiles: CheckedMessageImage[] = [],
) {
  const conversation = conversationId
    ? await findConversationData(db, conversationId)
    : await ensureConversationData(db, customerId);

  if (!conversation || conversation.customer_id !== customerId) {
    throw new Error("Conversation not found");
  }

  const saved = await serializeMessageRequest(requestId, async () => {
    const replay = await createMessageData(
      db,
      conversation.id,
      customerId,
      "customer",
      body,
      requestId,
      [],
      imageFiles.map((image) => image.contentHash),
      true,
    );

    const images = replay
      ? []
      : await prepareMessageImages(
          conversation.id,
          imageFiles,
          abortSignal,
          conversation.is_storefront_inquiry,
        );
    let saved;

    try {
      saved =
        replay ??
        (await createMessageData(
          db,
          conversation.id,
          customerId,
          "customer",
          body,
          requestId,
          images,
          undefined,
          false,
        ));

      if (!saved) throw new Error("Message persistence failed");
    } catch (error) {
      await cleanupMessageImages(images);
      throw error;
    }

    if (saved.replayed && images.length) await cleanupMessageImages(images);

    return saved;
  });

  return { message: messageDto(saved.message) };
}
