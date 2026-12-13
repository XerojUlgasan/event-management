import {
  notificationContentSchema,
  type NotificationContent,
} from "@event-management/contracts/notifications";
import { quotationEventScope } from "../../data/booking-requests/quotation-event-scope.js";
import { basePrice } from "../../services/quotations/quotation-context.js";
import {
  addUtcDays,
  insertIfNew,
  manilaInterval,
  scenarioId,
  type SeedDb,
} from "./context.js";
import type { seedRolloutCatalog } from "./rollout-catalog.js";

type InquiryFixture = {
  organizerId: string;
  adminId: string;
  customer: { id: string; display_name: string | null };
  catalog: Awaited<ReturnType<typeof seedRolloutCatalog>>;
  index: number;
  now: Date;
};

const inquiryNotes = [
  "Can we keep the path from the lawn to dinner clear for two guests with mobility aids?",
  "Could you share the covered option in case of rain?",
  "We need a projector and space for a short breakout after lunch.",
  "Please leave space for a small photo table near the entrance.",
  "Several guests are coming from Manila. Is there a clear drop-off point?",
  "Can the room use small tables for group discussion?",
  "Please let us know which floral colors you can source locally.",
  "We would like a short acoustic set during dinner.",
  "We need step-free access between the lobby and the meeting room.",
  "Could the formal program wrap by 7 PM for guests traveling home?",
  "Please send your plan for a smaller group and an earlier dinner.",
];

export async function seedRolloutInquiry(db: SeedDb, input: InquiryFixture) {
  const { organizerId, adminId, customer, catalog, index, now } = input;
  const pkg = catalog.package;
  const id = scenarioId(`rollout:inquiry:${organizerId}:${customer.id}`);

  const idFor = (record: string) => scenarioId(`rollout:${record}:${id}`);

  const reference = `SAL-${String(index + 1).padStart(3, "0")}`;
  const day = manilaInterval(addUtcDays(now, 14 + index * 7));
  const submittedAt = new Date(now.getTime() - (index + 2) * 86_400_000);
  const reviewedAt = new Date(submittedAt.getTime() + 3_600_000);
  const sentAt = new Date(reviewedAt.getTime() + 3_600_000);
  const status =
    index < 3 ? "accepted" : index < 6 ? "needs_details" : "under_review";

  const newInquiry = await insertIfNew(db, "booking_requests", {
    id,
    organizer_id: organizerId,
    customer_id: customer.id,
    reference,
    package_id: pkg.id,
    event_type: catalog.eventType,
    time_zone: "Asia/Manila",
    inquiry_details: JSON.stringify({
      contact: {
        name: customer.display_name ?? "Demo customer",
        phoneNumber: `091700000${String(index + 1).padStart(2, "0")}`,
      },
      guestCount: Math.min(pkg.max_guests, 22 + index * 3),
      budget: String(pkg.price),
      venuePreference: catalog.venue,
      venueMode: "outside",
      venue: null,
      package: { id: pkg.id, name: pkg.name },
      notes: inquiryNotes[index],
      dateFlexible: false,
      datePreference: null,
    }),
    status,
    submitted_at: submittedAt,
    created_at: submittedAt,
    updated_at: status === "under_review" ? submittedAt : reviewedAt,
  });

  // The inquiry and its children are created atomically. Preserve later user edits.
  if (!newInquiry) return;

  await insertIfNew(db, "event_days", {
    id: idFor("requested-day"),
    booking_request_id: id,
    day: day.day,
    starts_at: day.startsAt,
    ends_at: day.endsAt,
    status: "requested",
    venue_name: catalog.venue,
    created_at: submittedAt,
    updated_at: submittedAt,
  });

  const bookingPayload = { bookingRequestId: id, bookingReference: reference };
  async function notify(
    userId: string,
    sourceId: string,
    entry: NotificationContent,
    createdAt: Date,
  ) {
    const { type, payload } = notificationContentSchema.parse(entry);
    await insertIfNew(db, "notifications", {
      id: idFor(`notification:${type}`),
      organizer_id: organizerId,
      recipient_user_id: userId,
      source_event_id: sourceId,
      type,
      payload: JSON.stringify(payload),
      created_at: createdAt,
    });
  }

  const conversationId = idFor("conversation");
  await insertIfNew(db, "conversations", {
    id: conversationId,
    organizer_id: organizerId,
    customer_id: customer.id,
    booking_request_id: id,
    ai_enabled: false,
    created_at: submittedAt,
    updated_at:
      status === "accepted"
        ? sentAt
        : status === "needs_details"
          ? reviewedAt
          : submittedAt,
  });
  await insertIfNew(db, "messages", {
    id: idFor("customer-message"),
    conversation_id: conversationId,
    sender_id: customer.id,
    sender_role: "customer",
    body: inquiryNotes[index],
    created_at: submittedAt,
  });
  await insertIfNew(db, "booking_request_status_history", {
    id: idFor("submitted"),
    booking_request_id: id,
    status: "under_review",
    changed_by: customer.id,
    created_at: submittedAt,
  });
  await notify(
    adminId,
    id,
    { type: "booking_request_created", payload: bookingPayload },
    submittedAt,
  );

  if (status === "under_review") return;

  const reason =
    status === "accepted"
      ? "We have reviewed your requirements and prepared a quotation for your review."
      : "Could you confirm your preferred start time and final guest count so we can plan the setup?";
  const statusEventId = idFor("reviewed");
  await insertIfNew(db, "booking_request_status_history", {
    id: statusEventId,
    booking_request_id: id,
    status,
    changed_by: adminId,
    reason,
    created_at: reviewedAt,
  });
  await insertIfNew(db, "messages", {
    id: idFor("admin-reply"),
    conversation_id: conversationId,
    sender_id: adminId,
    sender_role: "admin",
    body: reason,
    created_at: reviewedAt,
  });
  await notify(
    customer.id,
    statusEventId,
    {
      type: "booking_status_updated",
      payload: { ...bookingPayload, status },
    },
    reviewedAt,
  );

  if (status !== "accepted") return;

  const quotationId = idFor("quotation");
  const amount = basePrice(pkg.price);

  if (amount === null)
    throw new Error(`Invalid price for seeded package ${pkg.id}`);

  const booking = await db
    .selectFrom("booking_requests")
    .selectAll()
    .where("id", "=", id)
    .executeTakeFirstOrThrow();
  const selectedPackage = await db
    .selectFrom("packages")
    .selectAll()
    .where("id", "=", pkg.id)
    .executeTakeFirstOrThrow();
  await insertIfNew(db, "quotations", {
    event_scope: JSON.stringify(
      await quotationEventScope(db, booking, selectedPackage, null),
    ),
    id: quotationId,
    booking_request_id: id,
    version: 1,
    currency: "PHP",
    base_amount_minor: amount,
    total_amount_minor: amount,
    items: "[]",
    status: "sent",
    offered_package_id: pkg.id,
    created_by: adminId,
    created_at: sentAt,
    updated_at: sentAt,
    sent_at: sentAt,
  });
  await insertIfNew(db, "messages", {
    id: idFor("quotation-message"),
    conversation_id: conversationId,
    sender_id: adminId,
    sender_role: "admin",
    body: "Here is the itemized quotation for your event.",
    quotation_id: quotationId,
    created_at: sentAt,
  });
  await notify(
    customer.id,
    quotationId,
    {
      type: "quotation_sent",
      payload: { conversationId, quotationId, version: 1 },
    },
    sentAt,
  );
  await insertIfNew(db, "audit_events", {
    id: idFor("quotation-audit"),
    organizer_id: organizerId,
    actor_id: adminId,
    action: "quotation.sent",
    entity_type: "quotation",
    entity_id: quotationId,
    metadata: JSON.stringify({ bookingRequestId: id, version: 1 }),
    created_at: sentAt,
  });
  await db
    .insertInto("inquiry_event_briefs")
    .values({
      booking_request_id: id,
      organizer_id: organizerId,
      quotation_id: quotationId,
      confirmed_by: adminId,
      confirmed_at: sentAt,
      evidence: "Customer agreed to the quotation in Messages.",
      rule_snapshot: JSON.stringify({
        authority: "owner_or_admin",
        evidencePrompt: "Record the customer's agreement.",
        revision: idFor("confirmation-rule"),
      }),
    })
    .execute();
  await insertIfNew(db, "messages", {
    id: idFor("booking-confirmed-message"),
    conversation_id: conversationId,
    sender_id: adminId,
    sender_role: "admin",
    body: "Booking confirmed for quotation version 1.",
    inquiry_milestone: "booking_confirmed",
    created_at: sentAt,
  });
  await db
    .updateTable("event_days")
    .set({ status: "scheduled", updated_at: sentAt })
    .where("id", "=", idFor("requested-day"))
    .execute();
}
