import {
  notificationContentSchema,
  type NotificationContent,
} from "@event-management/contracts/notifications";
import { pesosToCentavos } from "@event-management/contracts/money";
import {
  calculateServiceTotalMinor,
  type ServiceRateUnit,
} from "@event-management/contracts/catalog-service-terms";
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

  const day = manilaInterval(addUtcDays(now, 14 + index * 7));
  const submittedAt = new Date(now.getTime() - (index + 2) * 86_400_000);
  const reviewedAt = new Date(submittedAt.getTime() + 3_600_000);
  const firstQuoteSentAt = new Date(reviewedAt.getTime() + 3_600_000);
  const agreedAt = new Date(firstQuoteSentAt.getTime() + 60_000);
  const confirmedAt = new Date(agreedAt.getTime() + 60_000);
  const planningQuoteSentAt = new Date(confirmedAt.getTime() + 60_000);
  const planningChangedAt = new Date(planningQuoteSentAt.getTime() + 60_000);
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
    ...(index === 0 ? [manilaInterval(addUtcDays(now, 15 + index * 7))] : []),
  ];

  const dayIds = days.map((_, position) =>
    idFor(position === 0 ? "requested-day" : `requested-day:${position}`),
  );

  const requestedHours = days.map((_, position) => (position === 0 ? 4 : 8));

  const guestCount = Math.min(pkg.max_guests, 22 + index * 3);

  for (const [position, eventDay] of days.entries()) {
    const eventDayId = dayIds[position];
    await insertIfNew(db, "event_days", {
      id: eventDayId,
      booking_request_id: id,
      event_date: eventDay.day,
      starts_at: eventDay.startsAt,
      ends_at: eventDay.endsAt,
      guest_count: guestCount,
      status: "requested",
      created_at: submittedAt,
      updated_at: submittedAt,
    });
    await db
      .insertInto("event_days_package")
      .values({
        event_day_id: eventDayId,
        package_id: pkg.id,
        added_by: "customer",
        created_at: submittedAt,
        updated_at: submittedAt,
      })
      .execute();
    await db
      .insertInto("event_days_venue")
      .values({
        event_day_id: eventDayId,
        venue_id: catalog.venue.id,
        added_by: "customer",
        created_at: submittedAt,
        updated_at: submittedAt,
      })
      .execute();

    for (const [serviceIndex, service] of catalog.services.entries()) {
      await insertIfNew(db, "event_days_services", {
        id: idFor(`day:${position}:service:${serviceIndex}`),
        event_day_id: eventDayId,
        service_id: service.id,
        requested_hours: requestedHours[position],
        added_by: "customer",
        created_at: submittedAt,
        updated_at: submittedAt,
      });
    }
  }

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
    ai_enabled: false,
    created_at: submittedAt,
    updated_at:
      status === "accepted"
        ? days.length === 1
          ? confirmedAt
          : planningChangedAt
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

  function minor(pesos: number | null, label: string) {
    if (pesos === null || !Number.isFinite(pesos) || pesos < 0)
      throw new Error(`Invalid price for seeded ${label}`);

    const amount = pesosToCentavos(pesos);

    if (!Number.isSafeInteger(amount))
      throw new Error(`Invalid price for seeded ${label}`);

    return amount;
  }

  const quotationId = idFor("quotation");
  const sentAt = firstQuoteSentAt;

  const sectionIds = dayIds.map((_, position) =>
    idFor("quotation-section:" + position),
  );

  await insertIfNew(db, "booking_quotations", {
    id: quotationId,
    booking_request_id: id,
    version: 1,
    created_by: adminId,
    created_at: sentAt,
    updated_at: sentAt,
  });

  for (const [position, eventDayId] of dayIds.entries()) {
    const event = days[position];

    const quoteItems = [
      {
        item_type: "package" as const,
        package_id: pkg.id,
        venue_id: null,
        service_id: null,
        name: pkg.name,
        description: pkg.description,
        fixed_price_minor: minor(pkg.price, "package"),
        total_hours: null,
      },
      {
        item_type: "venue" as const,
        package_id: null,
        venue_id: catalog.venue.id,
        service_id: null,
        name: catalog.venue.name,
        description: catalog.venue.description,
        fixed_price_minor: minor(catalog.venue.fixed_price_pesos, "venue"),
        total_hours: null,
      },
      ...catalog.services
        .filter((service) => !catalog.includedServiceIds.has(service.id))
        .map((service) => {
          const hours = requestedHours[position];
          const price = calculateServiceTotalMinor({
            pricingMode: service.pricing_mode,
            rateUnit: service.rate_unit as ServiceRateUnit | null,
            basePriceMinor: BigInt(service.base_price_minor),
            pax: null,
            minutes: hours * 60,
            includedPax: null,
            includedMinutes: service.included_minutes,
            extraPaxRateMinor: null,
            extraHourRateMinor:
              service.extra_hour_rate_minor === null
                ? null
                : BigInt(service.extra_hour_rate_minor),
            maximumPax: service.maximum_pax,
            maximumMinutes: service.maximum_minutes,
          });

          if (!price.ok)
            throw new Error(
              `Invalid price for seeded service ${service.id}: ${price.reason}`,
            );

          return {
            item_type: "service" as const,
            package_id: null,
            venue_id: null,
            service_id: service.id,
            name: service.name,
            description: service.description,
            fixed_price_minor: Number(price.totalMinor),
            total_hours: hours,
          };
        }),
    ];

    const total = quoteItems.reduce(
      (sum, item) => sum + item.fixed_price_minor,
      0,
    );

    if (!Number.isSafeInteger(total))
      throw new Error("Invalid seeded quotation total");

    await insertIfNew(db, "event_days_quotations", {
      id: sectionIds[position],
      booking_quotation_id: quotationId,
      event_day_id: eventDayId,
      day_snapshot: JSON.stringify({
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
        quotation_id: sectionIds[position],
        sort_order: sortOrder,
        created_at: sentAt,
        updated_at: sentAt,
      });
  }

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

  for (const [position, eventDayId] of dayIds.entries()) {
    const dayDate = days[position].day;

    if (position > 0) {
      const updatedGuestCount = guestCount + 5;
      await insertIfNew(db, "messages", {
        id: idFor(`guest-count-message:${position}`),
        conversation_id: conversationId,
        sender_id: customer.id,
        sender_role: "customer",
        body: `Please update the guest count for ${dayDate} to ${updatedGuestCount}.`,
        created_at: planningChangedAt,
      });
      await db
        .updateTable("event_days")
        .set({ guest_count: updatedGuestCount, updated_at: planningChangedAt })
        .where("id", "=", eventDayId)
        .execute();
      await insertIfNew(db, "event_days_quotation_reviews", {
        id: idFor(`quotation-review:${position}`),
        quotation_id: sectionIds[position],
        change_type: "guest_count",
        previous_snapshot: JSON.stringify({ guestCount }),
        current_snapshot: JSON.stringify({ guestCount: updatedGuestCount }),
        status: "pending",
        changed_by: customer.id,
        created_at: planningChangedAt,
      });
      continue;
    }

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
        quotation_id: sectionIds[position],
        confirmed_by: adminId,
        confirmed_at: confirmedAt,
        evidence: "Customer agreed to the quotation in Messages.",
        rule_snapshot: JSON.stringify({
          selections: {
            packageName: pkg.name,
            packageMaxGuests: pkg.max_guests,
            venueName: catalog.venue.name,
            services: catalog.services.map(({ id, name }) => ({
              serviceId: id,
              name,
              included: catalog.includedServiceIds.has(id),
            })),
          },
        }),
      })
      .execute();
    await insertIfNew(db, "messages", {
      id: idFor("booking-confirmed-message"),
      conversation_id: conversationId,
      sender_id: adminId,
      sender_role: "admin",
      body: `${dayDate} is confirmed for quotation version 1.`,
      inquiry_milestone: "booking_confirmed",
      created_at: confirmedAt,
    });
  }
}
