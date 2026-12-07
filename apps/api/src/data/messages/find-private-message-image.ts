import { guestIsActive } from "../guest-chat/activity.js";
import { sql, type Kysely } from "kysely";
import { organizerAssistantPredicate } from "../../utils/ai-handoff.js";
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
      "i.interpretation",
      "i.validated_inquiry_photo",
      "c.customer_id",
      "c.organizer_id",
      "c.guest_identity_id",
    ])
    .select(guestIsActive().as("guest_active"))
    .select(storefrontConversation("c").as("is_storefront_inquiry"))
    .select(
      organizerAssistantPredicate("c.ai_handoff").as("is_organizer_assistant"),
    )
    .where("i.id", "=", id)
    .executeTakeFirst();
}

export async function ownsMessageImageGuestData(
  db: Kysely<DB>,
  identityId: string,
  organizerId: string,
  tokenHash: string,
) {
  return !!(await db
    .selectFrom("guest_chat_identities")
    .select("id")
    .where("id", "=", identityId)
    .where("organizer_id", "=", organizerId)
    .where("token_hash", "=", tokenHash)
    .executeTakeFirst());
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
