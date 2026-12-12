import {
  inquiryFilterSchema,
  type InquiryFilter,
  type OrganizerConversationInbox,
} from "@event-management/contracts/inquiry-desk";
import { createPage } from "@event-management/contracts/pagination";
import { z } from "@hono/zod-openapi";
import { sql, type Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import {
  messagePreview,
  type InquiryScope,
} from "../../data/inquiries/attention.js";
import { conversationInboxRows } from "../../data/inquiries/conversation-inbox.js";
import { countUnreadMessagesData } from "../../data/messages/count-unread-messages.js";
import {
  encodePageCursor,
  parsePageCursor,
  postgresTimestampSchema,
} from "../../utils/pagination.js";
import { utcTimestampSql } from "../../utils/sql-page.js";

const cursorSchema = z.object({ at: postgresTimestampSchema, key: z.string() });

export async function listConversationInbox(
  db: Kysely<DB>,
  scope: InquiryScope,
  {
    filter,
    limit,
    cursor,
  }: { filter: InquiryFilter; limit: number; cursor?: string },
): Promise<OrganizerConversationInbox> {
  const identity = JSON.stringify([
    "conversation-inbox",
    scope.organizerId,
    scope.storefrontOnly,
    filter,
  ]);
  const position = parsePageCursor(cursor, cursorSchema, identity);

  return db
    .transaction()
    .setIsolationLevel("repeatable read")
    .setAccessMode("read only")
    .execute(async (trx) => {
      const query = conversationInboxRows(trx, scope);

      const counts = await query
        .select(
          inquiryFilterSchema.options.map((key) =>
            sql<number>`count(*) filter (where ${sql.ref(key)})::int`.as(key),
          ),
        )
        .executeTakeFirstOrThrow();

      let filtered = query.where(filter, "=", true);

      if (position)
        filtered = filtered.where(
          sql<boolean>`(activity_at, row_key) < (${position.at}::timestamptz, ${position.key})`,
        );

      const rows = await filtered
        .selectAll()
        .select(utcTimestampSql("activity_at").as("at"))
        .orderBy("activity_at", "desc")
        .orderBy("row_key", "desc")
        .limit(limit + 1)
        .execute();

      const page = createPage(rows, limit, (row) =>
        encodePageCursor(identity, { at: row.at, key: row.row_key }),
      );

      const ids = page.items.flatMap((row) =>
        row.conversation_id ? [row.conversation_id] : [],
      );

      const unread = await countUnreadMessagesData(trx, ids, "admin");
      const latest = ids.length
        ? await trx
            .selectFrom("messages as m")
            .distinctOn("m.conversation_id")
            .where("m.conversation_id", "in", ids)
            .select(["m.id", "m.conversation_id", messagePreview.as("preview")])
            .orderBy("m.conversation_id")
            .orderBy("m.created_at", "desc")
            .orderBy("m.id", "desc")
            .execute()
        : [];

      const previews = new Map(latest.map((row) => [row.conversation_id, row]));

      return {
        counts,
        nextCursor: page.nextCursor,
        items: page.items.map((row) => {
          const message = row.conversation_id
            ? previews.get(row.conversation_id)
            : undefined;
          const preview = message?.preview ?? null;

          return {
            conversationId: row.conversation_id,
            aiEnabled: !!row.ai_enabled,
            needsOrganizer: row.needs_organizer,
            inquiryId: row.inquiry_id,
            customerName: row.customer_name,
            eventType: row.event_type,
            updatedAt: row.at,
            lastMessageId: message?.id ?? null,
            preview,
            unreadCount: row.conversation_id
              ? (unread.get(row.conversation_id) ?? 0)
              : 0,
            attention: row.inquiry_id
              ? {
                  isNew: !!row.new,
                  needsReply: !!row.needs_reply,
                  waitingMessageId: row.waiting ? row.waiting_message_id : null,
                  lastCustomerMessageId: row.last_customer_message_id,
                  followUpDue: !!row.follow_up_due,
                  nextAction: row.next_action,
                  closed: !!row.closed,
                  confirmed: !!row.confirmed,
                  latestMessage: preview,
                }
              : null,
          };
        }),
      };
    });
}
