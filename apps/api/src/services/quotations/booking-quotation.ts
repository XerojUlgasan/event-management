import { sql } from "kysely";
import {
  bookingQuotationSchema,
  MIN_CHECKOUT_WINDOW_MS,
} from "@event-management/contracts/quotations";
import type { Database } from "../../data/quotations/quotation-revision.js";
import {
  findAgreedQuotation,
  findQuoteData,
  hasPendingQuotationReviews,
} from "../../data/quotations/find-quotation.js";
import {
  dailyBasis,
  matchesIssuedQuotationRevisions,
} from "./daily-quotation.js";
import { quotationDto } from "./review-quotation.js";
import { quotationDeadline } from "../booking-payments/deadline.js";
import { quotationMoney } from "../booking-payments/summary.js";

export async function bookingQuotationDto(
  db: Database,
  id: string,
  {
    includeCheckoutClock = false,
    minCheckoutWindowMs = MIN_CHECKOUT_WINDOW_MS,
  }: { includeCheckoutClock?: boolean; minCheckoutWindowMs?: number } = {},
) {
  const header = await db
    .selectFrom("booking_quotations")
    .selectAll()
    .where("id", "=", id)
    .where("status", "in", ["sent", "superseded", "outdated"])
    .executeTakeFirst();

  if (!header || !header.sent_at) return undefined;

  const confirmed = await quotationWasConfirmed(db, id);
  const rows = await db
    .selectFrom("event_days_quotations as section")
    .innerJoin("event_days as day", "day.id", "section.event_day_id")
    .selectAll("section")
    .select("day.status as day_status")
    .where("section.booking_quotation_id", "=", id)
    .orderBy("section.created_at")
    .orderBy("section.id")
    .execute();

  const days = await Promise.all(
    rows.map(async (row) => {
      const quote = await findQuoteData(db, row.id);

      if (!quote) throw new Error("Quotation day missing");

      const snapshot =
        typeof row.day_snapshot === "string"
          ? JSON.parse(row.day_snapshot)
          : row.day_snapshot;

      const agreed =
        header.status === "sent" && !confirmed && row.day_status === "scheduled"
          ? await findAgreedQuotation(db, row.event_day_id)
          : undefined;
      const agreedAmountMinor = agreed?.total_amount_minor;

      return {
        ...quotationDto(quote),
        ...(agreedAmountMinor != null &&
          agreedAmountMinor !== quote.total_amount_minor && {
            agreedAmountMinor,
          }),
        eventDate: snapshot.eventDate,
        guestCount: snapshot.guestCount,
        startsAt: snapshot.startsAt,
        endsAt: snapshot.endsAt,
        setup: snapshot.setup,
        ...(snapshot.venue && { venue: snapshot.venue }),
      };
    }),
  );

  days.sort((a, b) => a.eventDate.localeCompare(b.eventDate));
  const booking = await db
    .selectFrom("booking_requests")
    .select("status")
    .where("id", "=", header.booking_request_id)
    .executeTakeFirstOrThrow();
  const closed = await db
    .selectFrom("inquiry_workflows")
    .select("closed_at")
    .where("booking_request_id", "=", header.booking_request_id)
    .executeTakeFirst();
  const open =
    header.status === "sent" &&
    !["cancelled", "declined"].includes(booking.status) &&
    !closed?.closed_at;
  let current =
    open &&
    !confirmed &&
    header.customer_response === null &&
    (await matchesBookingPlan(db, header.booking_request_id, id, false));
  const expiresAt = quotationDeadline(header);
  const now = Date.now();

  if (expiresAt && expiresAt.getTime() <= now) current = false;

  const total = days.reduce(
    (sum, day) => sum + BigInt(day.totalAmountMinor),
    0n,
  );

  if (total > BigInt(Number.MAX_SAFE_INTEGER))
    throw new Error("Quotation total outside supported range");

  const money = await quotationMoney(db, header, Number(total));

  const pendingRow = await db
    .selectFrom("booking_payments")
    .select(["id", "checkout_url", "checkout_expires_at"])
    .where("booking_quotation_id", "=", id)
    .where("status", "=", "pending")
    .where((eb) =>
      eb.or([
        eb("checkout_expires_at", ">", new Date(now)),
        eb("xendit_session_id", "is not", null),
      ]),
    )
    .executeTakeFirst();

  const pendingCheckout = Boolean(pendingRow);
  const checkoutEndsAt =
    pendingRow?.checkout_url &&
    pendingRow.checkout_expires_at &&
    pendingRow.checkout_expires_at.getTime() > now
      ? pendingRow.checkout_expires_at.toISOString()
      : null;

  const checkoutDeadline =
    money.dueMinor > 0 &&
    open &&
    !confirmed &&
    header.customer_response === "accepted" &&
    header.withdrawn_at === null
      ? expiresAt
      : null;

  const windowLeft = checkoutDeadline
    ? checkoutDeadline.getTime() - now
    : Number.NEGATIVE_INFINITY;
  // Resuming an open checkout needs every paying condition except the minimum
  // window a new checkout requires.
  const planMatches =
    checkoutDeadline !== null &&
    (windowLeft >= minCheckoutWindowMs ||
      (checkoutEndsAt !== null && windowLeft > 0)) &&
    (await matchesBookingPlan(db, header.booking_request_id, id, true));
  const venueHeld = money.venueUnavailableMinor > 0;
  const canPay = Boolean(
    !venueHeld && windowLeft >= minCheckoutWindowMs && planMatches,
  );
  const canResume = Boolean(
    !venueHeld && checkoutEndsAt !== null && windowLeft > 0 && planMatches,
  );

  return bookingQuotationSchema.parse({
    id: header.id,
    bookingRequestId: header.booking_request_id,
    version: header.version,
    currency: header.currency,
    status: header.status,
    previousQuotationId: header.previous_quotation_id,
    createdAt: header.created_at.toISOString(),
    updatedAt: header.updated_at.toISOString(),
    sentAt: header.sent_at.toISOString(),
    supersededAt: header.superseded_at?.toISOString() ?? null,
    expiredAt: header.expired_at?.toISOString() ?? null,
    days,
    totalAmountMinor: Number(total),
    downPaymentMinor:
      header.down_payment_minor === null
        ? null
        : Number(header.down_payment_minor),
    payment: {
      required: header.down_payment_required,
      autoConfirm: header.auto_confirm_by !== null,
      ...money,
      pendingCheckout,
      checkoutEndsAt,
      canResume,
      canPay,
    },
    expiryDays: header.expiry_days,
    expiresAt: expiresAt?.toISOString() ?? null,
    ...(includeCheckoutClock &&
      (checkoutDeadline || checkoutEndsAt) && {
        evaluatedAt: new Date(now).toISOString(),
      }),
    customerResponse: header.customer_response,
    responseMessage: header.response_message,
    respondedAt: header.responded_at?.toISOString() ?? null,
    withdrawnAt: header.withdrawn_at?.toISOString() ?? null,
    canRespond:
      current &&
      header.customer_response === null &&
      header.withdrawn_at === null,
    canWithdraw:
      open &&
      !confirmed &&
      header.customer_response === "accepted" &&
      header.withdrawn_at === null &&
      (!header.down_payment_required || money.dueMinor > 0) &&
      (!header.down_payment_required ||
        (!!expiresAt && expiresAt.getTime() > now)) &&
      !pendingCheckout &&
      (await matchesBookingPlan(db, header.booking_request_id, id, false)),
  });
}

export async function quotationWasConfirmed(db: Database, id: string) {
  return Boolean(
    await db
      .selectFrom("inquiry_event_briefs as brief")
      .innerJoin(
        "event_days_quotations as section",
        "section.id",
        "brief.quotation_id",
      )
      .select("brief.id")
      .where("section.booking_quotation_id", "=", id)
      .executeTakeFirst(),
  );
}

export async function matchesBookingPlan(
  db: Database,
  bookingId: string,
  quotationId: string,
  confirming: boolean,
) {
  const sections = await db
    .selectFrom("event_days_quotations")
    .select(["id", "event_day_id", "day_snapshot"])
    .where("booking_quotation_id", "=", quotationId)
    .execute();
  const days = await db
    .selectFrom("event_days as d")
    .select([
      "d.id",
      "d.status",
      sql<boolean>`d.decision_snapshot = public.event_day_decision_scope(d.id)`.as(
        "confirmed",
      ),
    ])
    .where("d.booking_request_id", "=", bookingId)
    .where("d.status", "in", ["requested", "scheduled"])
    .execute();

  if (days.length !== sections.length) return false;

  for (const day of days) {
    const section = sections.find((row) => row.event_day_id === day.id);

    if (!section || (day.status === "requested" && !day.confirmed))
      return false;

    const basis = await dailyBasis(db, bookingId, day.id);

    if (!basis || (await hasPendingQuotationReviews(db, section.id)))
      return false;

    if (
      !(await matchesIssuedQuotationRevisions(db, basis, section, confirming))
    )
      return false;
  }

  return true;
}
