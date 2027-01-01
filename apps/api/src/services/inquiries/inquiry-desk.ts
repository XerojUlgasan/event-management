import {
  inquiryCountsSchema,
  inquiryFilterSchema,
  type InquiryFilter,
  type InquiryCatalogItem,
} from "@event-management/contracts/inquiry-desk";
import { createPage } from "@event-management/contracts/pagination";
import { z } from "@hono/zod-openapi";
import { sql, type Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import {
  attentionDto,
  inquiryAttentionQuery,
  inquiryAttentionSelections,
  inquiryFilters,
  submittedInquiries,
  type InquiryScope,
} from "../../data/inquiries/attention.js";
import { getInquiryTerminalState } from "../../data/inquiries/terminal-state.js";
import {
  getInquiryCatalogPreview,
  listInquiryCatalogData,
} from "../../data/inquiries/catalog.js";
import {
  encodePageCursor,
  parsePageCursor,
  postgresTimestampSchema,
} from "../../utils/pagination.js";
import { keysetPredicate } from "../../utils/sql-page.js";
import {
  bookingRequestDtos,
  redactVenueDetails,
} from "../booking-requests/booking-request-response.js";

const inboxCursor = z.object({
  submittedAt: postgresTimestampSchema.and(z.iso.datetime({ precision: 6 })),
  id: z.uuid(),
});

export async function listInquiryDesk(
  db: Kysely<DB>,
  scope: InquiryScope,
  {
    filter,
    limit,
    cursor,
  }: { filter: InquiryFilter; limit: number; cursor?: string },
) {
  const cursorScope = JSON.stringify([
    "inquiries",
    scope.organizerId,
    scope.storefrontOnly,
    filter,
  ]);
  const position = parsePageCursor(cursor, inboxCursor, cursorScope);

  return db
    .transaction()
    .setIsolationLevel("repeatable read")
    .setAccessMode("read only")
    .execute(async (trx) => {
      const query = inquiryAttentionQuery(trx, scope);
      const filters = inquiryFilterSchema.options;

      const rawCounts = await query
        .select(
          filters.map((key) =>
            sql<string>`count(*) filter (where ${inquiryFilters[key]})`.as(key),
          ),
        )
        .executeTakeFirstOrThrow();

      const counts = inquiryCountsSchema.parse(
        Object.fromEntries(filters.map((key) => [key, Number(rawCounts[key])])),
      );

      const rows = await query
        .selectAll()
        .select(inquiryAttentionSelections)
        .where(inquiryFilters[filter])
        .$if(!!position, (query) =>
          query.where(
            keysetPredicate(
              "submitted_at",
              "id",
              position!.submittedAt,
              position!.id,
              "<",
            ),
          ),
        )
        .orderBy("submitted_at", "desc")
        .orderBy("id", "desc")
        .limit(limit + 1)
        .execute();

      const page = createPage(rows, limit, (row) =>
        encodePageCursor(cursorScope, {
          submittedAt: row.cursor_submitted_at,
          id: row.id,
        }),
      );

      const bookings = await bookingRequestDtos(
        trx,
        page.items,
        !scope.storefrontOnly,
      );

      return {
        bookingRequests: bookings.map((booking, index) => ({
          ...booking,
          eventDays: booking.eventDays.map(redactVenueDetails),
          attention: attentionDto(page.items[index]!),
        })),
        nextCursor: page.nextCursor,
        counts,
      };
    });
}

export async function getInquiryDeskDetail(
  db: Kysely<DB>,
  scope: InquiryScope,
  id: string,
) {
  return db
    .transaction()
    .setIsolationLevel("repeatable read")
    .setAccessMode("read only")
    .execute(async (trx) => {
      const row = await inquiryAttentionQuery(trx, scope)
        .selectAll()
        .select(inquiryAttentionSelections)
        .where("id", "=", id)
        .executeTakeFirst();

      if (!row) return null;

      const [bookingRequest] = await bookingRequestDtos(
        trx,
        [row],
        !scope.storefrontOnly,
      );
      const booking = bookingRequest!;

      const selections = await trx
        .selectFrom("event_days as day")
        .leftJoin(
          "event_days_package as package",
          "package.event_day_id",
          "day.id",
        )
        .leftJoin(
          "event_days_services as service",
          "service.event_day_id",
          "day.id",
        )
        .select(["package.package_version_id", "service.service_version_id"])
        .where("day.booking_request_id", "=", id)
        .orderBy("day.event_date")
        .orderBy("day.created_at")
        .orderBy("day.id")
        .execute();

      const catalogPreview = await getInquiryCatalogPreview(
        trx,
        scope.organizerId,
        selections.find((selection) => selection.package_version_id)
          ?.package_version_id ?? null,
        selections.flatMap(({ service_version_id }) =>
          service_version_id ? [service_version_id] : [],
        ),
      );

      return {
        bookingRequest: booking,
        catalogPreview,
        conversationId: row.conversation_id,
        attention: attentionDto(row),
      };
    });
}

export function clearInquiryWait(
  db: Kysely<DB>,
  scope: InquiryScope,
  id: string,
  waitingMessageId: string,
) {
  return db.transaction().execute(async (trx) => {
    const inquiry = await submittedInquiries(trx, scope)
      .select(["id", "customer_id", "status"])
      .where("id", "=", id)
      .forUpdate()
      .executeTakeFirst();

    if (!inquiry?.customer_id) return "not-found";

    if (await getInquiryTerminalState(trx, inquiry)) return "terminal";

    const thread = await trx
      .selectFrom("conversations")
      .select([
        "id",
        sql<string | null>`(inquiry_attention->>'waitingMessageId')::uuid`.as(
          "waiting_message_id",
        ),
      ])
      .where("organizer_id", "=", scope.organizerId)
      .where("booking_request_id", "=", id)
      .where("customer_id", "=", inquiry.customer_id)

      .forUpdate()
      .executeTakeFirst();

    if (!thread) return "not-found";

    if (!thread.waiting_message_id) return "cleared";

    if (thread.waiting_message_id !== waitingMessageId.toLowerCase())
      return "conflict";

    await trx
      .updateTable("conversations")
      .set({
        inquiry_attention: sql`coalesce(inquiry_attention, '{}'::jsonb) || '{"waitingMessageId":null}'::jsonb`,
      })
      .where("id", "=", thread.id)
      .execute();

    return "cleared";
  });
}

const catalogCursor = z.object({
  publishedAt: postgresTimestampSchema.and(z.iso.datetime({ precision: 6 })),
  id: z.uuid(),
});

export async function listInquiryCatalog(
  db: Kysely<DB>,
  scope: InquiryScope,
  inquiryId: string,
  {
    kind,
    q = "",
    limit,
    cursor,
  }: {
    kind: InquiryCatalogItem["kind"];
    q?: string;
    limit: number;
    cursor?: string;
  },
) {
  const inquiry = await submittedInquiries(db, scope)
    .select("id")
    .where("id", "=", inquiryId)
    .executeTakeFirst();

  if (!inquiry) return null;

  const cursorScope = JSON.stringify([
    "inquiry-catalog",
    scope.organizerId,
    inquiryId,
    kind,
    q,
  ]);
  const position = parsePageCursor(cursor, catalogCursor, cursorScope);
  const rows = await listInquiryCatalogData(
    db,
    scope.organizerId,
    kind,
    q,
    limit,
    position,
  );

  const page = createPage(rows, limit, ({ publishedAt, item }) =>
    encodePageCursor(cursorScope, { publishedAt, id: item.id }),
  );

  return {
    items: page.items.map(({ item }) => item),
    nextCursor: page.nextCursor,
  };
}
