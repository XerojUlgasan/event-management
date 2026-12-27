import { sql, type Kysely } from "kysely";
import { organizerReadableConversation } from "./conversation-access.js";
import type { DB } from "../../db/types.js";
import { canAdminAccessOrganizer } from "../auth/can-admin-access-organizer.js";
import {
  isOrganizerMember,
  storefrontConversation,
} from "../organizers/storefront-conversation.js";

export function findPrivateMessageImageData(db: Kysely<DB>, id: string) {
  return db
    .selectFrom("message_images as i")
    .innerJoin("messages as m", "m.id", "i.message_id")
    .innerJoin("conversations as c", "c.id", "m.conversation_id")
    .select([
      "i.storage_key",
      "i.mime_type",
      "i.byte_size",
      "i.validated_inquiry_photo",
      "c.customer_id",
      "c.organizer_id",
    ])
    .select(storefrontConversation("c").as("is_storefront_inquiry"))
    .select(organizerReadableConversation("c").as("organizer_readable"))
    .where("i.id", "=", id)
    .executeTakeFirst();
}

export async function canAdminReadMessageImageData(
  db: Kysely<DB>,
  organizerId: string,
  userId: string,
  isStorefrontInquiry = false,
) {
  return !!(await db
    .selectFrom("organizers as o")
    .select("o.id")
    .where("o.id", "=", organizerId)
    .where(
      isStorefrontInquiry
        ? isOrganizerMember(sql.ref("o.id"), userId)
        : canAdminAccessOrganizer(sql.ref("o.id"), userId),
    )
    .executeTakeFirst());
}
