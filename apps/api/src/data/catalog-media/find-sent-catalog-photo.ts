import { sql, type Expression, type Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import { organizerAssistantPredicate } from "../../utils/ai-handoff.js";
import { canAdminAccessOrganizer } from "../auth/can-admin-access-organizer.js";
import { isOrganizerMember } from "../organizers/storefront-conversation.js";
import { hasBookingSubmissionSource } from "../booking-requests/submission-source.js";

// Both new and historical snapshots store the server-selected public media path.
export const sentCatalogPhotoReference = (mediaId: Expression<string>) =>
  sql<boolean>`message.shared_catalog->>'photoUrl' = '/v1/catalog-media/' || ${mediaId}::text`;

export function findSentCatalogPhotoData(
  db: Kysely<DB>,
  mediaId: string,
  messageId: string,
  user: { id: string; role: string },
) {
  return db
    .selectFrom("messages as message")
    .innerJoin(
      "conversations as thread",
      "thread.id",
      "message.conversation_id",
    )
    .innerJoin("booking_requests as inquiry", (join) =>
      join
        .onRef("inquiry.id", "=", "thread.booking_request_id")
        .onRef("inquiry.organizer_id", "=", "thread.organizer_id")
        .onRef("inquiry.customer_id", "=", "thread.customer_id")
        .on("inquiry.submitted_at", "is not", null),
    )
    .innerJoin(
      "media_assets as media",
      "media.organizer_id",
      "thread.organizer_id",
    )
    .selectAll("media")
    .where("message.id", "=", messageId)
    .where("message.sender_role", "=", "admin")
    .where("media.id", "=", mediaId)
    .where("media.kind", "=", "image")
    .where("media.source", "=", "upload")
    .where(sentCatalogPhotoReference(sql.ref("media.id")))
    .where((eb) => eb.not(organizerAssistantPredicate("thread.ai_handoff")))
    .$if(user.role === "super_admin", (q) =>
      q.where(hasBookingSubmissionSource("inquiry", "storefront")),
    )
    .where((eb) =>
      eb.or([
        eb("thread.customer_id", "=", user.id),
        ...(user.role !== "super_admin"
          ? [canAdminAccessOrganizer(eb.ref("thread.organizer_id"), user.id)]
          : []),
        eb.and([
          hasBookingSubmissionSource("inquiry", "storefront"),
          isOrganizerMember(eb.ref("thread.organizer_id"), user.id),
        ]),
      ]),
    )
    .executeTakeFirst();
}
