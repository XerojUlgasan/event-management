import { addUtcDays, insertIfNew, type SeedDb } from "./context.js";
import type { InquiryFixture } from "./rollout-inquiries.js";
import { scenario, type Scenario } from "./scenario.js";
import { seedQuotationHistory } from "./quotation-history.js";

const timeZone = "Asia/Manila";

async function seedDays(db: SeedDb, s: Scenario) {
  const { days, bookingId, customer, submittedAt, key, audit } = s;

  for (const day of days) {
    await db
      .insertInto("event_days")
      .values({
        id: day.id,
        booking_request_id: bookingId,
        event_date: day.day,
        starts_at: day.startsAt,
        ends_at: day.endsAt,
        guest_count: day.guestCount,
        venue_kind: day.venue ? "separate" : "none",
        status: "requested",
        created_at: submittedAt,
        updated_at: submittedAt,
      })
      .execute();
    const selection = {
      event_day_id: day.id,
      added_by: "customer" as const,
      created_at: submittedAt,
      updated_at: submittedAt,
    };

    if (day.pkg)
      await db
        .insertInto("event_days_package")
        .values({
          ...selection,
          package_id: day.pkg.id,
          package_version_id: day.pkg.version_id,
        })
        .execute();

    if (day.venue)
      await db
        .insertInto("event_days_venue")
        .values({
          ...selection,
          venue_id: day.venue.id,
          venue_version_id: day.venue.version_id,
        })
        .execute();

    for (const service of day.services) {
      await db
        .insertInto("event_days_services")
        .values({
          ...selection,
          id: key(`selection:${day.id}:${service.id}`),
          service_id: service.id,
          service_version_id: service.version_id,
          requested_hours: 2,
        })
        .execute();
    }

    await audit(
      "event_day.requested",
      "event_day",
      day.id,
      customer.id,
      submittedAt,
    );
  }
}

async function seedStatus(db: SeedDb, s: Scenario) {
  const {
    index,
    key,
    bookingId,
    customer,
    status,
    at,
    notify,
    adminId,
    organizerId,
    payload,
    audit,
  } = s;
  const statuses = [
    { status: "under_review" as const, minute: 0, reason: null },
    ...(status === "accepted" || status === "cancelled"
      ? [
          {
            status: "needs_details" as const,
            minute: 30,
            reason:
              "Please confirm the number of guests and the venue access time.",
          },
        ]
      : []),
    ...(status === "under_review"
      ? []
      : [
          {
            status,
            minute: index >= 48 ? 620 : 180,
            reason: {
              accepted: "The team can prepare a proposal for your dates.",
              needs_details:
                "Please confirm the final headcount before we continue.",
              declined:
                "We cannot meet the requested dates and budget together.",
              cancelled: "Our group has decided to postpone the event.",
            }[status],
          },
        ]),
  ];

  for (const event of statuses) {
    const id = key(`status:${event.status}`);
    const first = event.status === "under_review";
    const actor = first || event.status === "cancelled" ? customer.id : adminId;
    const time = at(event.minute);
    await db
      .insertInto("booking_request_status_history")
      .values({
        id,
        booking_request_id: bookingId,
        status: event.status,
        changed_by: actor,
        reason: event.reason,
        created_at: time,
      })
      .execute();

    if (first) {
      await audit(
        "booking_request.submitted_manual",
        "booking_request",
        bookingId,
        customer.id,
        time,
      );
      await notify(
        bookingId,
        adminId,
        {
          type: "booking_request_created",
          payload: { ...payload, organizerId },
        },
        time,
      );
    } else {
      await audit(
        "booking_request.status_updated",
        "booking_request_status_history",
        id,
        actor,
        time,
        { ...payload, status: event.status },
      );

      if (event.status === "cancelled")
        await notify(
          id,
          adminId,
          {
            type: "booking_cancelled_by_customer",
            payload: { ...payload, organizerId },
          },
          time,
        );
      else if (event.status === status || index <= 13)
        await notify(
          id,
          customer.id,
          {
            type: "booking_status_updated",
            payload: { ...payload, status: event.status },
          },
          time,
        );
    }
  }
}

async function seedWorkflow(db: SeedDb, s: Scenario) {
  const {
    index,
    key,
    bookingId,
    status,
    organizerId,
    adminId,
    customer,
    followUp,
    at,
    days,
    audit,
    notify,
    payload,
  } = s;

  if (status === "under_review") return;

  const closed = status === "cancelled" || status === "declined";
  const follow = !closed && !s.confirmed;
  await db
    .insertInto("inquiry_workflows")
    .values({
      booking_request_id: bookingId,
      organizer_id: organizerId,
      closed_at: closed ? at(620) : null,
      follow_up_action: follow
        ? status === "accepted"
          ? "Check deposit and confirm dates"
          : "Request the revised guest list"
        : null,
      follow_up_due_on: follow ? followUp : null,
      follow_up_time_zone: follow ? timeZone : null,
    })
    .execute();

  if (status !== "accepted") return;

  const id = key("consultation");
  const kind = index % 2 === 0 ? "call" : "visit";
  const location =
    kind === "call"
      ? "Phone consultation"
      : s.catalog.profile.location.city + " office";
  const state =
    index <= 25 ? "completed" : index <= 28 ? "cancelled" : "scheduled";
  const scheduled =
    state === "scheduled"
      ? new Date(days[0].startsAt.getTime() - 86400000)
      : at(240);
  const local = new Date(scheduled.getTime() + 8 * 3600000).toISOString();
  await db
    .insertInto("inquiry_consultations")
    .values({
      id,
      organizer_id: organizerId,
      booking_request_id: bookingId,
      created_by: adminId,
      created_at: at(190),
      type: kind,
      status: state,
      location,
      scheduled_at: scheduled,
      time_zone: timeZone,
      decisions: state === "completed" ? s.answer : null,
      updated_at: at(state === "completed" ? 270 : 200),
    })
    .execute();
  await audit(
    "inquiry.consultation_scheduled",
    "inquiry_consultation",
    id,
    adminId,
    at(190),
  );
  await notify(
    id,
    customer.id,
    {
      type: "consultation_updated",
      payload: {
        ...payload,
        kind,
        location,
        change: state === "cancelled" ? "cancelled" : "scheduled",
        date: local.slice(0, 10),
        time: local.slice(11, 16),
        timeZone,
        previous: null,
      },
    },
    at(200),
  );
}

async function seedDayRequests(db: SeedDb, s: Scenario) {
  const {
    index,
    days,
    bookingId,
    organizerId,
    customer,
    adminId,
    at,
    notify,
    audit,
    key,
    payload,
  } = s;
  const pending = index >= 20 && index <= 25;

  if (!pending && index > 16) return;

  for (const [position, day] of (pending ? days.slice(0, 1) : days).entries()) {
    const id = key(`request:${position}`);
    const approved = s.cancelSecondDay && position === 1;
    const kind =
      approved || (index + position) % 2 !== 0 ? "cancel" : "reschedule";
    const proposedDate =
      kind === "reschedule" ? addUtcDays(day.startsAt, 2) : null;
    const reason =
      "Our suppliers have committed to the original date and cannot change it this close to the event.";
    const details = { ...payload, kind, date: day.day, proposedDate } as const;
    const source = await db
      .selectFrom("event_days")
      .select("updated_at")
      .where("id", "=", day.id)
      .executeTakeFirstOrThrow();

    await db
      .insertInto("event_day_change_requests")
      .values({
        id,
        booking_request_id: bookingId,
        event_day_id: day.id,
        source_day_updated_at: source.updated_at,
        kind,
        payload: proposedDate ? { proposedDate } : {},
        requested_by: customer.id,
        status: pending ? "pending" : approved ? "approved" : "declined",
        created_at: at(600),
        decided_at: pending ? null : at(660),
        decided_by: pending ? null : adminId,
        decline_reason: pending || approved ? null : reason,
      })
      .execute();
    await audit(
      "event_day.change_requested",
      "event_day_change_request",
      id,
      customer.id,
      at(600),
    );
    await notify(
      id,
      adminId,
      { type: "day_change_requested", payload: { ...details, organizerId } },
      at(600),
    );

    if (approved) {
      await db
        .updateTable("booking_quotations")
        .set({ status: "outdated", expired_at: at(660), updated_at: at(660) })
        .where("booking_request_id", "=", bookingId)
        .where("status", "=", "sent")
        .execute();
      await db
        .updateTable("event_days")
        .set({ status: "cancelled", updated_at: at(660) })
        .where("id", "=", day.id)
        .execute();
      await s.message(
        660,
        "admin",
        `We cancelled ${day.day} as requested. Your first day remains confirmed.`,
        { milestone: "event_day_cancelled" },
      );
      await notify(
        id,
        customer.id,
        {
          type: "event_day_updated",
          payload: {
            ...payload,
            eventDayId: day.id,
            change: "cancelled",
            date: day.day,
            previousDate: null,
          },
        },
        at(660),
      );
    } else if (!pending)
      await notify(
        id,
        customer.id,
        { type: "day_change_declined", payload: { ...details, reason } },
        at(660),
      );
  }
}

async function seedThread(db: SeedDb, s: Scenario) {
  const {
    index,
    customer,
    organizerId,
    conversationId,
    bookingId,
    submittedAt,
    at,
    message,
    days,
    question,
    answer,
    status,
    quoted,
  } = s;
  const day = days[0];
  await db
    .insertInto("conversations")
    .values({
      id: conversationId,
      organizer_id: organizerId,
      customer_id: customer.id,
      booking_request_id: bookingId,
      created_at: submittedAt,
      updated_at: submittedAt,
    })
    .execute();
  await message(
    0,
    "customer",
    `We are planning a ${s.eventType.toLowerCase()} for ${day.guestCount} guests on ${day.day}. ${question}`,
  );
  await message(15, "admin", answer);
  const reference = await message(
    20,
    "customer",
    index <= 46
      ? "Here is a photo of the arrangement we like."
      : "Would there be a separate space for our guests to wait?",
  );

  if (index <= 46 && !s.calendarOnly) await s.referencePhoto(reference);

  await message(
    30,
    "admin",
    index <= 46
      ? "We can use that as a reference for your layout. When can we start setup?"
      : "We can reserve the lobby for early arrivals. What time do you need it?",
  );
  await message(
    50,
    "customer",
    days.length > 1
      ? "We will have access from 9 AM on both days."
      : "The venue will open for us at 9 AM.",
  );
  await message(
    75,
    "admin",
    `I have listed ${day.services.map((service) => service.name).join(" and ")}. Does that look right?`,
  );
  await message(
    100,
    "customer",
    day.pkg
      ? `Yes, alongside the ${day.pkg.name} package.`
      : `Yes. Please include the rental for ${day.venue?.name}.`,
  );
  await message(
    180,
    "admin",
    status === "accepted"
      ? "We can prepare a cost breakdown. I will also arrange a consultation."
      : "I will check availability with the team.",
  );

  if (quoted) await seedQuotationHistory(db, s);

  if (s.confirmed) await seedDayRequests(db, s);
  else if (status === "accepted") {
    await message(
      530,
      "admin",
      "Your dates will be confirmed once we verify the deposit.",
    );
    await message(
      550,
      "customer",
      index <= 28
        ? "I am arranging payment now."
        : "Please let me know how to retry the deposit.",
      { unread: true },
    );
  } else if (status === "needs_details") {
    await message(530, "customer", "Can I send the revised list here?");
    await message(
      550,
      "admin",
      "Yes, please send the final list in this thread.",
      { unread: true },
    );
  } else if (status === "declined") {
    await message(
      600,
      "customer",
      "We have very little flexibility on our dates and budget.",
    );

    if (quoted)
      await message(
        620,
        "admin",
        "We cannot accommodate both constraints. Thank you for considering us.",
      );
  } else if (status === "cancelled") {
    await message(
      600,
      "customer",
      "Our plans have changed. Please cancel the inquiry.",
      { unread: true },
    );
  } else {
    await message(
      240,
      "customer",
      "Could you also check the earliest supplier arrival time?",
      { unread: index > 44 },
    );

    if (index <= 44)
      await message(
        270,
        "admin",
        "I will check this with the venue coordinator.",
        { unread: true },
      );
  }

  const latest = await db
    .selectFrom("messages")
    .select(["id", "created_at", "sender_role"])
    .where("conversation_id", "=", conversationId)
    .orderBy("created_at", "desc")
    .limit(2)
    .execute();
  const [last, prior] = latest;
  await db
    .updateTable("conversations")
    .set({
      updated_at: last.created_at,
      inquiry_attention: JSON.stringify({
        newCleared: true,
        waitingMessageId: status === "needs_details" ? last.id : null,
        answeredCustomerMessageId:
          last.sender_role === "admin" ? prior.id : null,
      }),
    })
    .where("id", "=", conversationId)
    .execute();
}

export async function seedHistory(db: SeedDb, input: InquiryFixture) {
  const s = scenario(db, input);
  const {
    bookingId,
    organizerId,
    customer,
    key,
    eventType,
    status,
    submittedAt,
    days,
    at,
  } = s;
  const inserted = await insertIfNew(db, "booking_requests", {
    id: bookingId,
    organizer_id: organizerId,
    customer_id: customer.id,
    submission_key: key("submission"),
    event_type: eventType,
    time_zone: timeZone,
    contact_name: customer.display_name ?? "Demo customer",
    phone_number: `091700000${String((input.index % 10) + 1).padStart(2, "0")}`,
    budget: String(days[0].pkg?.price ?? 85000),
    notes: s.question,
    status,
    submitted_at: submittedAt,
    created_at: submittedAt,
    updated_at: at(
      status === "under_review" ? 0 : input.index >= 48 ? 620 : 180,
    ),
  });

  if (!inserted) {
    const existing = await db
      .selectFrom("booking_requests")
      .select(["organizer_id", "customer_id"])
      .where("id", "=", bookingId)
      .executeTakeFirstOrThrow();

    if (
      existing.organizer_id !== organizerId ||
      existing.customer_id !== customer.id
    )
      throw new Error(
        `Rollout inquiry identity is already in use: ${bookingId}`,
      );

    return;
  }

  await seedDays(db, s);
  await seedStatus(db, s);
  await seedThread(db, s);
  await seedWorkflow(db, s);

  if (status === "declined" || status === "cancelled") {
    await db
      .updateTable("booking_quotations")
      .set({ status: "outdated", expired_at: at(620), updated_at: at(620) })
      .where("booking_request_id", "=", bookingId)
      .where("status", "=", "sent")
      .execute();
    await db
      .updateTable("event_days")
      .set({
        status,
        decline_reason:
          status === "declined"
            ? "The requested dates and budget are unavailable together."
            : null,
        updated_at: at(620),
      })
      .where("booking_request_id", "=", bookingId)
      .execute();
  }
}
