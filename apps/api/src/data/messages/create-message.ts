import { assertStorefrontConversationOpen } from "./storefront-availability.js";
import { touchBookingRevisionData } from "../booking-requests/booking-revision.js";
import { getInquiryTerminalState } from "../inquiries/terminal-state.js";
import { organizerReadableConversation } from "./conversation-access.js";
import { withConversationActivity } from "../guest-chat/activity.js";
import {
  enqueueImageMessageProcessingData,
  messageProcessingSelection,
} from "./message-processing.js";
import {
  insertMessageImagesData,
  listMessageImagesData,
  matchingMessageImagesData,
  type SavedMessageImage,
} from "./message-images.js";
import {
  clearPendingAiHandoff,
  parseAiHandoff,
} from "../../utils/ai-handoff.js";
import { sql, type Kysely } from "kysely";
import { assertGuestActive } from "../guest-chat/guest-conversation.js";
import type { DB } from "../../db/types.js";
import { publishConversationMessageData } from "./publish-conversation-message.js";
import { activeOrganizerManager } from "../auth/can-admin-access-organizer.js";
import {
  inquiryCatalogItemSchema,
  inquiryReplySchema,
  type InquiryReply,
} from "@event-management/contracts/inquiry-desk";
import {
  customerMessages,
  lockConversationInquiry,
} from "../inquiries/attention.js";
import {
  lockInquiryCatalogItemData,
  sharedCatalogDestinationSelection,
} from "../inquiries/catalog.js";

type Database = Kysely<DB>;

export class InquiryMessageError extends Error {}

export async function createMessageData(
  db: Database,
  conversationId: string,
  senderId: string,
  senderRole: "customer" | "admin",
  body: string,
  requestId?: string,
  images: SavedMessageImage[] = [],
  imageHashes = images.map((image) => image.content_hash),
  preflight = false,
  organizerId?: string,
  storefrontOnly = false,
  inquiryReply?: InquiryReply,
) {
  const answeredCustomerMessageId =
    inquiryReply?.answeredCustomerMessageId?.toLowerCase() ?? null;
  const waitForReply = inquiryReply?.waitForReply ?? false;
  const catalogItem = inquiryReply?.catalogItem && {
    ...inquiryReply.catalogItem,
    id: inquiryReply.catalogItem.id.toLowerCase(),
  };

  return db.transaction().execute(async (trx) => {
    const inquiry = await lockConversationInquiry(
      trx,
      conversationId,
      senderId,
      senderRole,
      organizerId,
    );

    const conversation = await trx
      .selectFrom("conversations")
      .selectAll()
      .where("id", "=", conversationId)
      .$if(senderRole === "admin", (query) =>
        query.where(
          organizerReadableConversation("conversations", storefrontOnly),
        ),
      )
      .$if(Boolean(organizerId), (query) =>
        query
          .where("organizer_id", "=", organizerId!)
          .where(({ exists, selectFrom }) =>
            exists(
              selectFrom("organizer_memberships")
                .select("organizer_id")
                .where("organizer_id", "=", organizerId!)
                .where("user_id", "=", senderId)
                .$if(!storefrontOnly, (membership) =>
                  membership.where(
                    activeOrganizerManager("organizer_memberships"),
                  ),
                ),
            ),
          ),
      )
      .forUpdate()
      .executeTakeFirst();

    if (
      !conversation ||
      (senderRole === "customer" && conversation.customer_id !== senderId)
    )
      throw new Error("Conversation not found");

    if (requestId) {
      const previous = await trx
        .selectFrom("messages")
        .selectAll()
        .select(sharedCatalogDestinationSelection("messages"))
        .where("id", "=", requestId)
        .executeTakeFirst();

      if (previous) {
        const savedReply = inquiryReplySchema.safeParse(
          previous.inquiry_reply,
        ).data;
        const savedCatalog = inquiryCatalogItemSchema.safeParse(
          previous.shared_catalog,
        ).data;

        if (
          previous.conversation_id !== conversation.id ||
          previous.sender_id !== senderId ||
          previous.sender_role !== senderRole ||
          previous.body !== body ||
          (savedReply?.answeredCustomerMessageId ?? null) !==
            answeredCustomerMessageId ||
          (savedReply?.waitForReply ?? false) !== waitForReply ||
          savedCatalog?.kind !== catalogItem?.kind ||
          savedCatalog?.id !== catalogItem?.id ||
          !(await matchingMessageImagesData(trx, previous.id, imageHashes))
        )
          throw new Error("Message request conflict");

        const sender = await trx
          .selectFrom("users")
          .select(["display_name", "email"])
          .where("id", "=", senderId)
          .executeTakeFirstOrThrow();

        return {
          aiEnabled: conversation.ai_enabled,
          aiVersion: conversation.ai_version,
          aiHandoff: parseAiHandoff(conversation.ai_handoff),
          replayed: true,
          message: {
            ...previous,
            images: await listMessageImagesData(trx, previous.id),
            processing:
              (
                await trx
                  .selectFrom("messages as m")
                  .select(messageProcessingSelection())
                  .where("m.id", "=", previous.id)
                  .executeTakeFirst()
              )?.processing ?? null,
            sender_display_name: sender.display_name,
            sender_email: sender.email,
          },
        };
      }
    }

    if (conversation.guest_identity_id)
      assertGuestActive(await withConversationActivity(trx, conversation));

    const terminalState = inquiry
      ? await getInquiryTerminalState(trx, inquiry)
      : null;

    if (
      terminalState &&
      senderRole === "admin" &&
      (waitForReply || catalogItem)
    )
      throw new InquiryMessageError("This inquiry is no longer open");

    await assertStorefrontConversationOpen(trx, conversation.id);

    if (preflight) return null;

    if (
      (!inquiry || !conversation.organizer_id) &&
      (answeredCustomerMessageId || waitForReply || catalogItem)
    )
      throw new InquiryMessageError(
        "Inquiry reply requires a submitted inquiry",
      );

    const sharedCatalog =
      catalogItem && conversation.organizer_id
        ? await lockInquiryCatalogItemData(
            trx,
            conversation.organizer_id,
            catalogItem,
          )
        : null;

    if (catalogItem && !sharedCatalog)
      throw new InquiryMessageError(
        "This listing is unavailable. Replace the attached card to send.",
      );

    let answersLatest = false;

    if (inquiry && senderRole === "admin" && conversation.customer_id) {
      const messages = customerMessages(
        trx,
        conversation.id,
        conversation.customer_id,
      );
      const latest = await messages
        .select("id")
        .orderBy("created_at", "desc")
        .orderBy("id", "desc")
        .executeTakeFirst();
      const isLatest = answeredCustomerMessageId === (latest?.id ?? null);

      if (
        !isLatest &&
        answeredCustomerMessageId &&
        !(await messages
          .select("id")
          .where("id", "=", answeredCustomerMessageId)
          .executeTakeFirst())
      )
        throw new InquiryMessageError(
          "Observed customer message is unavailable",
        );

      answersLatest = isLatest && !terminalState;
    }

    const previousHandoff = parseAiHandoff(conversation.ai_handoff);
    const aiHandoff =
      senderRole === "admin"
        ? clearPendingAiHandoff(conversation.ai_handoff)
        : previousHandoff;
    const aiEnabled = senderRole === "admin" ? false : conversation.ai_enabled;
    const aiVersion =
      conversation.ai_version +
      (senderRole === "admin" &&
      (conversation.ai_enabled || previousHandoff?.pending)
        ? 1
        : 0);

    const row = await trx
      .insertInto("messages")
      .values({
        ...(requestId ? { id: requestId } : {}),
        conversation_id: conversation.id,
        // Storefront replies must follow earlier inquiry milestones in thread order.
        created_at: inquiry?.is_storefront_inquiry
          ? sql<Date>`greatest(clock_timestamp(), (
              select max(m.created_at) + interval '1 microsecond'
              from messages m where m.conversation_id = ${conversation.id}::uuid
            ))`
          : sql<Date>`clock_timestamp()`,
        sender_id: senderId,
        sender_role: senderRole,
        body,
        read_at: null,
        inquiry_reply:
          inquiry && senderRole === "admin"
            ? JSON.stringify({ answeredCustomerMessageId, waitForReply })
            : null,
        shared_catalog: sharedCatalog
          ? JSON.stringify(sharedCatalog.item)
          : null,
      })
      .onConflict((conflict) => conflict.column("id").doNothing())
      .returningAll()
      .executeTakeFirst();

    // Another conversation can insert the same globally unique ID while its
    // row lock is held. Do not expose that message to this customer.
    if (!row) throw new Error("Message request conflict");

    await insertMessageImagesData(trx, row.id, conversation.id, images);

    const processing = await enqueueImageMessageProcessingData(
      trx,
      row.id,
      { ...conversation, ai_enabled: aiEnabled, ai_version: aiVersion },
      senderRole,
      images.some((image) => !image.validated_inquiry_photo),
    );

    const reopens = senderRole === "customer" && terminalState === "closed";

    if (reopens && inquiry && conversation.organizer_id) {
      await trx
        .updateTable("inquiry_workflows")
        .set({ closed_at: null })
        .where("booking_request_id", "=", inquiry.id)
        .where("organizer_id", "=", conversation.organizer_id)
        .execute();
      await touchBookingRevisionData(trx, inquiry.id);
    }

    await trx
      .updateTable("conversations")
      .set({
        updated_at: row.created_at,
        ai_enabled: aiEnabled,
        ai_version: aiVersion,
        ...(senderRole === "admin" ? { ai_handoff: aiHandoff } : {}),
        ...(inquiry && (senderRole === "customer" || answersLatest || reopens)
          ? {
              inquiry_attention: sql`coalesce(inquiry_attention, '{}'::jsonb) || ${JSON.stringify(
                {
                  ...(senderRole === "customer"
                    ? { waitingMessageId: null }
                    : {}),
                  ...(answersLatest || reopens ? { newCleared: true } : {}),
                  ...(answersLatest ? { answeredCustomerMessageId } : {}),
                  ...(answersLatest && waitForReply
                    ? { waitingMessageId: row.id }
                    : {}),
                },
              )}::jsonb`,
            }
          : {}),
      })
      .where("id", "=", conversation.id)
      .execute();
    const sender = await trx
      .selectFrom("users")
      .select(["display_name", "email"])
      .where("id", "=", senderId)
      .executeTakeFirstOrThrow();

    await publishConversationMessageData(trx, conversation.id, row.id);

    return {
      aiEnabled,
      aiVersion,
      aiHandoff,
      replayed: false,
      message: {
        ...row,
        shared_catalog_destination: sharedCatalog?.destination,
        images,
        processing,
        sender_display_name: sender.display_name,
        sender_email: sender.email,
      },
    };
  });
}
