import { sql, type Kysely, type Transaction } from "kysely";
import type {
  InquiryAttention,
  InquiryFilter,
} from "@event-management/contracts/inquiry-desk";
import type { DB } from "../../db/types.js";
import { organizerAssistantPredicate } from "../../utils/ai-handoff.js";
import { utcTimestampSql } from "../../utils/sql-page.js";
import { hasBookingSubmissionSource } from "../booking-requests/submission-source.js";

export type InquiryScope = { organizerId: string; storefrontOnly: boolean };

export function submittedInquiries(
  db: Kysely<DB>,
  { organizerId, storefrontOnly }: InquiryScope,
) {
  return db
    .selectFrom("booking_requests")
    .where("booking_requests.organizer_id", "=", organizerId)
    .where("booking_requests.submitted_at", "is not", null)
    .$if(storefrontOnly, (query) =>
      query.where(hasBookingSubmissionSource("booking_requests", "storefront")),
    );
}

export function customerMessages(
  db: Kysely<DB>,
  conversationId: string,
  customerId: string,
) {
  return db
    .selectFrom("messages")
    .where("conversation_id", "=", conversationId)
    .where("sender_id", "=", customerId)
    .where("sender_role", "=", "customer")
    .where("guest_origin", "=", false);
}

const closed = sql<boolean>`workflow.closed_at is not null or booking_requests.status in ('declined', 'cancelled')`;

const confirmed = sql<boolean>`exists (
  select 1 from event_days d
  where d.booking_request_id = booking_requests.id
    and d.status = 'scheduled'
) and not exists (
  select 1 from event_days d
  where d.booking_request_id = booking_requests.id
    and (d.status in ('requested', 'postponed') or (d.status = 'scheduled' and not exists (
      select 1 from inquiry_event_briefs brief
      where brief.event_day_id = d.id
        and brief.booking_request_id = booking_requests.id
        and brief.organizer_id = booking_requests.organizer_id
    )))
) and not exists (
  select 1 from booking_quotations quote
  where quote.booking_request_id = booking_requests.id
    and quote.status = 'sent' and quote.customer_response = 'accepted'
    and quote.withdrawn_at is null
    and not exists (
      select 1 from inquiry_event_briefs brief
      join event_days_quotations section on section.id = brief.quotation_id
      where section.booking_quotation_id = quote.id
    )
)`;

export function inquiryAttentionQuery(db: Kysely<DB>, scope: InquiryScope) {
  const rows = submittedInquiries(db, scope)
    .leftJoin("inquiry_workflows as workflow", (join) =>
      join
        .onRef("workflow.booking_request_id", "=", "booking_requests.id")
        .onRef("workflow.organizer_id", "=", "booking_requests.organizer_id"),
    )
    .leftJoin("conversations as thread", (join) =>
      join
        .onRef("thread.booking_request_id", "=", "booking_requests.id")
        .onRef("thread.organizer_id", "=", "booking_requests.organizer_id")
        .onRef("thread.customer_id", "=", "booking_requests.customer_id")
        .on(
          sql<boolean>`not ${organizerAssistantPredicate("thread.ai_handoff")}`,
        ),
    )
    .leftJoinLateral(
      (eb) =>
        eb
          .selectFrom("messages as incoming")
          .select("incoming.id")
          .whereRef("incoming.conversation_id", "=", "thread.id")
          .whereRef("incoming.sender_id", "=", "thread.customer_id")
          .where("incoming.sender_role", "=", "customer")
          .where("incoming.guest_origin", "=", false)
          .orderBy("incoming.created_at", "desc")
          .orderBy("incoming.id", "desc")
          .limit(1)
          .as("customer_message"),
      (join) => join.onTrue(),
    )
    .selectAll("booking_requests")
    .select([
      utcTimestampSql("booking_requests.updated_at").as("revision"),
      utcTimestampSql("booking_requests.submitted_at").as(
        "cursor_submitted_at",
      ),
      "thread.id as conversation_id",
      sql<
        string | null
      >`(thread.inquiry_attention->>'waitingMessageId')::uuid`.as(
        "waiting_message_id",
      ),
      "customer_message.id as last_customer_message_id",
      sql<boolean>`not coalesce((thread.inquiry_attention->>'newCleared')::boolean, false)`.as(
        "new_pending",
      ),
      sql<boolean>`customer_message.id is distinct from (thread.inquiry_attention->>'answeredCustomerMessageId')::uuid`.as(
        "unanswered",
      ),
      closed.as("closed"),
      confirmed.as("confirmed"),
      "workflow.follow_up_action as next_action",
      sql<boolean>`coalesce(workflow.follow_up_due_on <= (transaction_timestamp() at time zone workflow.follow_up_time_zone)::date, false)`.as(
        "due",
      ),
    ]);

  return db.selectFrom(rows.as("inquiry"));
}

const open = sql<boolean>`not closed and not confirmed`;

const needsReply = sql<boolean>`(new_pending or unanswered)`;

export const inquiryFilters = {
  all_open: open,
  new: sql<boolean>`${open} and new_pending`,
  needs_reply: sql<boolean>`${open} and ${needsReply}`,
  waiting: sql<boolean>`${open} and not ${needsReply} and waiting_message_id is not null`,
  follow_up_due: sql<boolean>`${open} and due`,
  history: sql<boolean>`not (${open})`,
} satisfies Record<InquiryFilter, ReturnType<typeof sql<boolean>>>;

// The inbox and event queue show the same preview for text, catalog shares and photos.
export const messagePreview = sql<string | null>`coalesce(
  nullif(m.body, ''), m.shared_catalog->>'name',
  case when exists (select 1 from message_images where message_id = m.id) then 'Photo' end
)`;

export const inquiryAttentionSelections = [
  inquiryFilters.new.as("is_new"),
  inquiryFilters.needs_reply.as("needs_reply"),
  sql<
    string | null
  >`case when ${inquiryFilters.waiting} then waiting_message_id end`.as(
    "active_waiting_message_id",
  ),
  inquiryFilters.follow_up_due.as("follow_up_due"),
  sql<string | null>`(
    select ${messagePreview} from messages m where m.conversation_id = inquiry.conversation_id
    order by m.created_at desc, m.id desc limit 1
  )`.as("latest_message"),
] as const;

export function attentionDto(row: {
  is_new: boolean;
  needs_reply: boolean;
  active_waiting_message_id: string | null;
  last_customer_message_id: string | null;
  follow_up_due: boolean;
  next_action: string | null;
  closed: boolean;
  confirmed: boolean;
  latest_message: string | null;
}): InquiryAttention {
  return {
    isNew: row.is_new,
    needsReply: row.needs_reply,
    waitingMessageId: row.active_waiting_message_id,
    lastCustomerMessageId: row.last_customer_message_id,
    followUpDue: row.follow_up_due,
    nextAction: row.next_action,
    closed: row.closed,
    confirmed: row.confirmed,
    latestMessage: row.latest_message,
  };
}

// Match the workflow and quote lock order (booking, then conversation).
export async function lockConversationInquiry(
  trx: Transaction<DB>,
  conversationId: string,
  senderId: string,
  senderRole: "admin" | "customer",
  organizerId?: string,
) {
  return trx
    .selectFrom("booking_requests")
    .innerJoin("conversations as thread", (join) =>
      join
        .onRef("thread.booking_request_id", "=", "booking_requests.id")
        .onRef("thread.organizer_id", "=", "booking_requests.organizer_id")
        .onRef("thread.customer_id", "=", "booking_requests.customer_id"),
    )
    .select([
      "booking_requests.id",
      "booking_requests.status",
      hasBookingSubmissionSource("booking_requests", "storefront").as(
        "is_storefront_inquiry",
      ),
    ])
    .where("thread.id", "=", conversationId)
    .where("booking_requests.submitted_at", "is not", null)
    .where((eb) => eb.not(organizerAssistantPredicate("thread.ai_handoff")))
    .$if(senderRole === "customer", (query) =>
      query.where("thread.customer_id", "=", senderId),
    )
    .$if(Boolean(organizerId), (query) =>
      query.where("thread.organizer_id", "=", organizerId!),
    )
    .forUpdate("booking_requests")
    .executeTakeFirst();
}
