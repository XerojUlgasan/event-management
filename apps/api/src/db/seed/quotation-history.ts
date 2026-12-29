import { sql } from "kysely";
import {
  dailyBasis,
  quotationItemValues,
  quotationItemVersionValues,
} from "../../services/quotations/daily-quotation.js";
import type { SeedDb } from "./context.js";
import type { Scenario } from "./scenario.js";
import { seedPreparation } from "./preparation.js";

const deposit = 200_000n;

async function quoteDay(
  db: SeedDb,
  s: Scenario,
  day: Scenario["days"][number],
  version: number,
  minute: number,
) {
  const { bookingId, key, adminId, at, index } = s;
  const section = key(`section:${version}:${day.id}`);
  const created = at(minute);
  await db
    .updateTable("event_days")
    .set({
      decision_at: created,
      decision_by: adminId,
      decision_snapshot: sql`public.event_day_decision_scope(${day.id}::uuid)`,
    })
    .where("id", "=", day.id)
    .execute();
  const basis = await dailyBasis(db, bookingId, day.id);

  if (!basis) throw new Error("Missing pricing for seeded event day");

  const snapshot = {
    linePricingVersion: 1,
    scopeRevision: basis.scopeRevision,
    pricingRevision: basis.pricingRevision,
    eventDate: day.day,
    startsAt: day.startsAt,
    endsAt: day.endsAt,
    guestCount: day.guestCount,
    setup: null,
  };
  await db
    .insertInto("event_days_quotations")
    .values({
      id: section,
      booking_quotation_id: key(`quote:${version}`),
      event_day_id: day.id,
      day_snapshot: JSON.stringify(snapshot),
      reviewed_at: s.draft ? null : created,
      revision_reason:
        version > 1
          ? "Updated the guest list and supplier arrangements."
          : null,
      created_at: created,
      updated_at: created,
    })
    .execute();

  const items = basis.items.filter(
    (i) => i.type !== "discount" && i.type !== "fee",
  );

  const lines = items.map((item, sort_order) => ({
    ...quotationItemValues(item),
    ...quotationItemVersionValues(basis, item),
    id: key(`line:${section}:${sort_order}`),
    quotation_id: section,
    sort_order,
    created_at: created,
    updated_at: created,
  }));

  await db.insertInto("event_days_quotations_items").values(lines).execute();
  const adjustments = [
    {
      type: "fee" as const,
      name: "Supplier delivery and pickup",
      price: 120000n,
    },
  ];
  const discount = version === 2 && index <= 15 && day === s.days[0];
  const extras = discount
    ? [
        ...adjustments,
        {
          type: "discount" as const,
          name: "Two-day delivery discount",
          price: 50000n,
        },
      ]
    : adjustments;

  for (const [i, item] of extras.entries()) {
    await db
      .insertInto("event_days_quotations_items")
      .values({
        id: key(`line:${section}:${item.type}`),
        quotation_id: section,
        item_type: item.type,
        name: item.name,
        quantity: 1,
        unit_price_minor: item.price,
        fixed_price_minor: item.price,
        sort_order: lines.length + i,
        created_at: created,
        updated_at: created,
      })
      .execute();
  }

  return section;
}

async function recordPayment(
  db: SeedDb,
  s: Scenario,
  quote: string,
  minute: number,
) {
  const { index, organizerId, bookingId, customer, key, at, now, audit } = s;
  const status =
    index <= 25
      ? "paid"
      : index <= 28
        ? "pending"
        : index <= 31
          ? "expired"
          : "canceled";
  const id = key("payment");
  const started =
    status === "pending" ? new Date(now.getTime() - 600000) : at(minute);
  await db
    .insertInto("booking_payments")
    .values({
      id,
      organizer_id: organizerId,
      booking_request_id: bookingId,
      booking_quotation_id: quote,
      amount_minor: deposit,
      currency: "PHP",
      status,
      created_at: started,
      checkout_expires_at: new Date(started.getTime() + 3600000),
      paid_at: status === "paid" ? at(minute + 3) : null,
      xendit_payment_id: status === "paid" ? `demo-${id}` : null,
    })
    .execute();
  await audit(
    "booking_payment.created",
    "booking_payment",
    id,
    customer.id,
    started,
  );
}

async function review(
  db: SeedDb,
  s: Scenario,
  section: string,
  minute: number,
) {
  const { key, customer, days, at, revised, adminId } = s;
  const day = days[0];
  const id = key("review");
  const guestCount = day.guestCount - 2;
  const created = at(minute);
  await db
    .insertInto("event_days_quotation_reviews")
    .values({
      id,
      quotation_id: section,
      changed_by: customer.id,
      change_type: "guest_count",
      created_at: created,
      previous_snapshot: JSON.stringify({ guestCount: day.guestCount }),
      current_snapshot: JSON.stringify({ guestCount }),
    })
    .execute();
  await db
    .updateTable("event_days")
    .set({ guest_count: guestCount, updated_at: created })
    .where("id", "=", day.id)
    .execute();
  day.guestCount = guestCount;

  if (revised) {
    await db
      .updateTable("event_days_quotation_reviews")
      .set({
        status: "revised",
        reviewed_at: at(minute + 10),
        reviewed_by: adminId,
      })
      .where("id", "=", id)
      .execute();
  }
}

export async function seedQuotationHistory(db: SeedDb, s: Scenario) {
  const {
    index,
    adminId,
    organizerId,
    bookingId,
    customer,
    conversationId,
    at,
    key,
    payload,
    audit,
    notify,
    message,
    days,
    revised,
    confirmed,
  } = s;
  const versions = revised ? 2 : 1;
  const credit = index <= 16;

  for (let version = 1; version <= versions; version++) {
    const final = version === versions;
    const minute = final ? 480 : 360;
    const quote = key(`quote:${version}`);
    const previous = version === 1 ? null : key("quote:1");
    const paymentRequired = index <= 34;
    await db
      .insertInto("booking_quotations")
      .values({
        id: quote,
        booking_request_id: bookingId,
        version,
        previous_quotation_id: previous,
        created_by: adminId,
        created_at: at(minute),
        updated_at: at(minute),
        down_payment_required: paymentRequired,
        down_payment_minor: paymentRequired ? deposit : null,
        expiry_days: paymentRequired ? 21 : 7,
        terms: "Please confirm guest numbers and supplier access before setup.",
      })
      .execute();
    await audit("quotation.drafted", "quotation", quote, adminId, at(minute), {
      ...payload,
      version,
    });

    if (credit && previous) {
      await db
        .insertInto("booking_quotation_credits")
        .values({
          booking_request_id: bookingId,
          booking_quotation_id: quote,
          booking_payment_id: key("payment"),
          amount_minor: deposit,
          created_at: at(minute),
        })
        .execute();
    }

    const sections = [];

    for (const day of days)
      sections.push(await quoteDay(db, s, day, version, minute));

    if (s.draft) {
      await message(
        minute,
        "admin",
        "We have started a draft. Can you confirm the final headcount?",
      );
      await message(
        minute + 10,
        "customer",
        "I am still waiting on two families. I can send a final list this week.",
      );

      return;
    }

    const sent = at(minute + 5);

    if (previous)
      await db
        .updateTable("booking_quotations")
        .set({ status: "superseded", superseded_at: sent, updated_at: sent })
        .where("id", "=", previous)
        .execute();

    await db
      .updateTable("booking_quotations")
      .set({ status: "sent", sent_at: sent, updated_at: sent })
      .where("id", "=", quote)
      .execute();
    await message(
      minute + 5,
      "admin",
      previous
        ? "Here is the revised quote for the smaller group."
        : "Here is the cost breakdown for your event.",
      { quote },
    );
    await notify(
      quote,
      customer.id,
      {
        type: "quotation_sent",
        payload: { ...payload, quotationId: quote, conversationId, version },
      },
      sent,
    );
    await audit("quotation.sent", "quotation", quote, adminId, sent, {
      ...payload,
      version,
    });
    const response =
      !final && !credit
        ? "changes_requested"
        : index <= 34
          ? "accepted"
          : index <= 36
            ? "changes_requested"
            : index >= 48
              ? "declined"
              : null;
    const reply =
      response === "accepted"
        ? `I agree to quotation version ${version} for the booking.`
        : response === "declined"
          ? "This is above our budget. We will pass on this proposal."
          : response === "changes_requested"
            ? "Two guests cannot join us. Could you revise the quotation?"
            : "I will review this with the family and get back to you.";
    await message(minute + 15, "customer", reply);

    if (response) {
      await db
        .updateTable("booking_quotations")
        .set({
          customer_response: response,
          responded_at: at(minute + 15),
          responded_by: customer.id,
          response_message: response === "changes_requested" ? reply : null,
          updated_at: at(minute + 15),
        })
        .where("id", "=", quote)
        .execute();
      await notify(
        key(`response:${version}`),
        adminId,
        {
          type: "quotation_responded",
          payload: { ...payload, organizerId, quotationId: quote, response },
        },
        at(minute + 15),
      );
    }

    if (paymentRequired && (credit ? version === 1 : final))
      await recordPayment(db, s, quote, minute + 18);

    if (!final || (index >= 35 && index <= 37))
      await review(db, s, sections[0], minute + 30);

    if (!final || !confirmed) continue;

    const confirmedAt = at(540);

    for (const [i, day] of days.entries()) {
      await db
        .updateTable("event_days")
        .set({ status: "scheduled", updated_at: confirmedAt })
        .where("id", "=", day.id)
        .execute();
      await db
        .insertInto("inquiry_event_briefs")
        .values({
          id: key(`brief:${i}`),
          event_day_id: day.id,
          booking_request_id: bookingId,
          organizer_id: organizerId,
          quotation_id: sections[i],
          confirmed_by: adminId,
          confirmed_at: confirmedAt,
          evidence: "Customer agreement in Messages and a paid deposit.",
        })
        .execute();
    }

    const milestone = await message(
      540,
      "admin",
      `Booking confirmed for quotation version ${version}.`,
      { milestone: "booking_confirmed" },
    );
    await notify(
      milestone,
      customer.id,
      {
        type: "booking_confirmed",
        payload: {
          ...payload,
          quotationId: quote,
          dates: days.map((d) => d.day),
        },
      },
      confirmedAt,
    );
    await seedPreparation(db, {
      bookingId,
      eventType: s.eventType,
      confirmedAt,
      now: s.now,
      days,
      cancelledDayId: s.cancelSecondDay ? days[1].id : undefined,
    });

    if (!revised) {
      await message(550, "customer", "When should we send the guest list?");
      await message(
        555,
        "admin",
        "Please send it before our final supplier walkthrough.",
      );
    }

    if (!s.cancelSecondDay)
      await message(
        560,
        "customer",
        "Thank you. We will coordinate the details with our suppliers.",
      );
  }
}
