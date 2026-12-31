import { sql } from "kysely";
import {
  dailyBasis,
  quotationItemValues,
  quotationItemVersionValues,
} from "../../services/quotations/daily-quotation.js";
import {
  notificationContentSchema,
  type NotificationContent,
} from "@event-management/contracts/notifications";
import {
  insertIfNew,
  manilaInterval,
  scenarioId,
  type SeedDb,
} from "./context.js";
import type { seedRolloutCatalog } from "./rollout-catalog.js";

import { seedCalendar } from "./calendar.js";
import { seedPreparation } from "./preparation.js";
import { seedHistory } from "./history.js";

export type InquiryFixture = {
  organizerId: string;
  adminId: string;
  customer: { id: string; display_name: string | null };
  catalog: Awaited<ReturnType<typeof seedRolloutCatalog>>;
  index: number;
  upgradeOriginal: boolean;
  calendarOnly: boolean;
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

  if (index >= inquiryNotes.length) return seedHistory(db, input);

  const pkg = catalog.package;
  const id = scenarioId(`rollout:inquiry:${organizerId}:${customer.id}`);

  const idFor = (record: string) => scenarioId(`rollout:${record}:${id}`);

  const calendar = seedCalendar(now);
  const day = manilaInterval(calendar.eventDate(index, 0));
  const submittedAt = calendar.submittedAt(index);
  const reviewedAt = new Date(submittedAt.getTime() + 3_600_000);
  const firstQuoteSentAt = new Date(reviewedAt.getTime() + 3_600_000);
  const agreedAt = new Date(firstQuoteSentAt.getTime() + 60_000);
  const confirmedAt = new Date(agreedAt.getTime() + 60_000);
  const secondDayAddedAt = new Date(confirmedAt.getTime() + 60_000);
  const status =
    index < 3 ? "accepted" : index < 6 ? "needs_details" : "under_review";

  const newInquiry = await insertIfNew(db, "booking_requests", {
    id,
    organizer_id: organizerId,
    customer_id: customer.id,
    submission_key: idFor("submission"),
    event_type: catalog.eventType,
    time_zone: "Asia/Manila",
    contact_name: customer.display_name ?? "Demo customer",
    phone_number: `091700000${String(index + 1).padStart(2, "0")}`,
    budget: String(pkg.price),
    notes: inquiryNotes[index],
    status,
    submitted_at: submittedAt,
    created_at: submittedAt,
    updated_at: status === "under_review" ? submittedAt : reviewedAt,
  });

  // The inquiry and its children are created atomically. Preserve later user edits.
  if (!newInquiry) {
    const stored = await db
      .selectFrom("booking_requests")
      .select(["organizer_id", "customer_id"])
      .where("id", "=", id)
      .executeTakeFirstOrThrow();

    if (
      stored.organizer_id !== organizerId ||
      stored.customer_id !== customer.id
    )
      throw new Error(`Rollout inquiry identity is already in use: ${id}`);

    if (input.upgradeOriginal && status === "accepted") {
      const original = await db
        .selectFrom("event_days as d")
        .innerJoin("inquiry_event_briefs as b", "b.event_day_id", "d.id")
        .select(["d.id", "d.starts_at", "d.ends_at", "b.confirmed_at"])
        .where("d.booking_request_id", "=", id)
        .where("d.id", "=", idFor("requested-day"))
        .where("d.status", "=", "scheduled")
        .where("b.quotation_id", "=", idFor("quotation-section:0"))
        .where(({ not, exists, selectFrom }) =>
          not(
            exists(
              selectFrom("event_checklist_items")
                .select("id")
                .where("booking_id", "=", id),
            ),
          ),
        )
        .where(({ not, exists, selectFrom }) =>
          not(
            exists(
              selectFrom("event_customer_requirements")
                .select("id")
                .where("booking_id", "=", id),
            ),
          ),
        )
        .where(({ not, exists, selectFrom }) =>
          not(
            exists(
              selectFrom("event_timeline_items")
                .select("id")
                .whereRef("event_day_id", "=", "d.id"),
            ),
          ),
        )
        .executeTakeFirst();

      if (original?.starts_at && original.ends_at)
        await seedPreparation(db, {
          bookingId: id,
          eventType: catalog.eventType,
          confirmedAt: original.confirmed_at,
          now,
          days: [
            {
              id: original.id,
              startsAt: original.starts_at,
              endsAt: original.ends_at,
            },
          ],
        });
    }

    return;
  }

  await insertIfNew(db, "audit_events", {
    id: idFor("submitted-audit"),
    organizer_id: organizerId,
    actor_id: customer.id,
    action: "booking_request.submitted_manual",
    entity_type: "booking_request",
    entity_id: id,
    created_at: submittedAt,
  });

  const days = [
    day,
    ...(index === 0 || index === 6
      ? [manilaInterval(calendar.eventDate(index, 1))]
      : []),
  ];

  const dayIds = days.map((_, position) =>
    idFor(position === 0 ? "requested-day" : `requested-day:${position}`),
  );

  const requestedHours = days.map((_, position) => (position === 0 ? 4 : 8));

  const guestCount = Math.max(pkg.max_guests, 22 + index * 3);

  async function seedDay(position: number, at: Date) {
    const eventDay = days[position];
    const eventDayId = dayIds[position];
    await insertIfNew(db, "event_days", {
      id: eventDayId,
      booking_request_id: id,
      event_date: eventDay.day,
      starts_at: eventDay.startsAt,
      ends_at: eventDay.endsAt,
      guest_count: guestCount,
      venue_kind:
        catalog.venue.id !== pkg.venue_id &&
        catalog.venue.max_guests >= guestCount
          ? "separate"
          : "none",
      status: "requested",
      created_at: at,
      updated_at: at,
    });
    await db
      .insertInto("event_days_package")
      .values({
        event_day_id: eventDayId,
        package_id: pkg.id,
        package_version_id: pkg.version_id,
        added_by: "customer",
        created_at: at,
        updated_at: at,
      })
      .execute();

    if (
      catalog.venue.id !== pkg.venue_id &&
      catalog.venue.max_guests >= guestCount
    )
      await db
        .insertInto("event_days_venue")
        .values({
          event_day_id: eventDayId,
          venue_id: catalog.venue.id,
          venue_version_id: catalog.venue.version_id,
          added_by: "customer",
          created_at: at,
          updated_at: at,
        })
        .execute();

    for (const [serviceIndex, service] of catalog.services
      .slice(0, 2)
      .entries()) {
      await insertIfNew(db, "event_days_services", {
        id: idFor(`day:${position}:service:${serviceIndex}`),
        event_day_id: eventDayId,
        service_id: service.id,
        service_version_id: service.version_id,
        requested_hours: requestedHours[position],
        added_by: "customer",
        created_at: at,
        updated_at: at,
      });
    }
  }

  await seedDay(0, submittedAt);

  if (days.length > 1 && status !== "accepted") await seedDay(1, submittedAt);

  const bookingPayload = { bookingRequestId: id };
  async function notify(
    userId: string,
    sourceId: string,
    entry: NotificationContent,
    createdAt: Date,
  ) {
    const { type, payload } = notificationContentSchema.parse(entry);
    await insertIfNew(db, "notifications", {
      id: idFor(`notification:${type}:${sourceId}`),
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
    inquiry_attention:
      status === "under_review"
        ? null
        : JSON.stringify({
            newCleared: true,
            answeredCustomerMessageId: idFor("customer-message"),
            waitingMessageId:
              status === "needs_details" ? idFor("admin-reply") : null,
          }),
    created_at: submittedAt,
    updated_at:
      status === "accepted"
        ? days.length === 1
          ? confirmedAt
          : secondDayAddedAt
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
  const sentAt = firstQuoteSentAt;

  const sectionId = idFor("quotation-section:0");
  const position = 0;
  const eventDayId = dayIds[position];

  await insertIfNew(db, "booking_quotations", {
    id: quotationId,
    booking_request_id: id,
    version: 1,
    created_by: adminId,
    created_at: sentAt,
    updated_at: sentAt,
  });

  await db
    .updateTable("event_days")
    .set({
      decision_at: reviewedAt,
      decision_by: adminId,
      decision_snapshot: sql`public.event_day_decision_scope(${eventDayId}::uuid)`,
    })
    .where("id", "=", eventDayId)
    .execute();

  const basis = await dailyBasis(db, id, eventDayId);

  if (!basis) throw new Error("Unable to prepare seeded quotation");

  const event = days[position];

  const quoteItems = basis.items.map((item) => ({
    ...quotationItemValues(item),
    ...quotationItemVersionValues(basis, item),
  }));

  const total = quoteItems.reduce(
    (sum, item) => sum + Number(item.fixed_price_minor),
    0,
  );

  if (!Number.isSafeInteger(total))
    throw new Error("Invalid seeded quotation total");

  await insertIfNew(db, "event_days_quotations", {
    id: sectionId,
    booking_quotation_id: quotationId,
    event_day_id: eventDayId,
    day_snapshot: JSON.stringify({
      linePricingVersion: 1,
      scopeRevision: basis.scopeRevision,
      pricingRevision: basis.pricingRevision,
      eventDate: event.day,
      startsAt: event.startsAt,
      endsAt: event.endsAt,
      guestCount,
      setup: null,
    }),
    reviewed_at: sentAt,
    created_at: sentAt,
    updated_at: sentAt,
  });

  for (const [sortOrder, item] of quoteItems.entries())
    await insertIfNew(db, "event_days_quotations_items", {
      ...item,
      id: idFor(`quotation:${position}:item:${sortOrder}`),
      quotation_id: sectionId,
      sort_order: sortOrder,
      created_at: sentAt,
      updated_at: sentAt,
    });

  await db
    .updateTable("booking_quotations")
    .set({ status: "sent", sent_at: sentAt, updated_at: sentAt })
    .where("id", "=", quotationId)
    .execute();
  await insertIfNew(db, "messages", {
    id: idFor("quotation-message"),
    conversation_id: conversationId,
    sender_id: adminId,
    sender_role: "admin",
    body: "Here is your itemized booking quotation.",
    quotation_id: quotationId,
    created_at: sentAt,
  });
  await notify(
    customer.id,
    quotationId,
    {
      type: "quotation_sent",
      payload: {
        ...bookingPayload,
        conversationId,
        quotationId,
        version: 1,
      },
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
    metadata: JSON.stringify({
      bookingRequestId: id,
      version: 1,
    }),
    created_at: sentAt,
  });

  await db
    .updateTable("booking_quotations")
    .set({
      customer_response: "accepted",
      responded_by: customer.id,
      responded_at: agreedAt,
      updated_at: agreedAt,
    })
    .where("id", "=", quotationId)
    .execute();

  await insertIfNew(db, "messages", {
    id: idFor("quotation-agreement-message"),
    conversation_id: conversationId,
    sender_id: customer.id,
    sender_role: "customer",
    body: `I agree to quotation version 1 for the booking.`,
    created_at: agreedAt,
  });
  await db
    .updateTable("event_days")
    .set({ status: "scheduled", updated_at: confirmedAt })
    .where("id", "=", eventDayId)
    .execute();

  await db
    .insertInto("inquiry_event_briefs")
    .values({
      event_day_id: eventDayId,
      booking_request_id: id,
      organizer_id: organizerId,
      quotation_id: sectionId,
      confirmed_by: adminId,
      confirmed_at: confirmedAt,
      evidence: "Customer agreed to the quotation in Messages.",
    })
    .execute();
  await insertIfNew(db, "messages", {
    id: idFor("booking-confirmed-message"),
    conversation_id: conversationId,
    sender_id: adminId,
    sender_role: "admin",
    body: `Booking confirmed for quotation version 1.`,
    inquiry_milestone: "booking_confirmed",
    created_at: confirmedAt,
  });

  await notify(
    customer.id,
    idFor("booking-confirmed-message"),
    {
      type: "booking_confirmed",
      payload: { ...bookingPayload, quotationId, dates: [day.day] },
    },
    confirmedAt,
  );

  await seedPreparation(db, {
    bookingId: id,
    eventType: catalog.eventType,
    confirmedAt,
    now,
    days: [{ id: eventDayId, ...day }],
  });

  if (days.length > 1) {
    await seedDay(1, secondDayAddedAt);
    await db
      .updateTable("booking_quotations")
      .set({
        status: "outdated",
        expired_at: secondDayAddedAt,
        updated_at: secondDayAddedAt,
      })
      .where("id", "=", quotationId)
      .execute();
  }
}
