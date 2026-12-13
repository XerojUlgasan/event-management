import { isDeepStrictEqual } from "node:util";
import {
  confirmationStateSchema,
  eventScopeSchema,
  type ConfirmationState,
  type ConfirmInquiryInput,
  type SaveInquiryBudgetReviewInput,
} from "@event-management/contracts/inquiry-confirmation";
import {
  inquiryAgreedScopeSchema,
  noInquiryPlanning,
} from "@event-management/contracts/inquiry-workflow";
import { inquiryDetailsSchema } from "@event-management/contracts/organizer-inquiry";
import { sql, type Kysely, type Selectable, type Transaction } from "kysely";
import { privateDraftSchema } from "../../controllers/quotations/schemas.js";
import { activeOrganizerManager } from "../../data/auth/can-admin-access-organizer.js";
import { touchBookingRevisionData } from "../../data/booking-requests/booking-revision.js";
import {
  listInquiryChecks,
  recordInquiryCheck,
} from "../../data/booking-requests/inquiry-workflow-records.js";
import { hasBookingVenuePreference } from "../../data/booking-requests/booking-planning-scope.js";
import { savePackageDayDefaults } from "../../data/booking-requests/package-day-services.js";
import { listBookingEventDaysData } from "../../data/booking-requests/list-booking-event-days.js";
import { listEventServicesData } from "../../data/booking-requests/list-event-services.js";
import { lockAnyPackageData } from "../../data/booking-requests/lock-any-package.js";
import {
  alternativeDatesBlocker,
  quotationEventScope,
  quotationScopeRevision,
} from "../../data/booking-requests/quotation-event-scope.js";
import { resolveBookingPackageData } from "../../data/booking-requests/resolve-booking-package.js";
import { selectSubmittedBookings } from "../../data/booking-requests/select-submitted-bookings.js";
import { workflowTerminalState } from "../../data/inquiries/terminal-state.js";
import { postInquiryMilestone } from "../../data/messages/post-inquiry-milestone.js";
import { latestDeliveredQuoteData } from "../../data/quotations/list-quotations.js";
import type { DB, Packages, Quotations } from "../../db/types.js";
import { serviceError } from "../../utils/service-result.js";
import {
  budgetRevision,
  feasibilityScope,
  inquiryCheckAvailability,
  visibleWorkflowChecks,
  resolvedWorkflowScope,
  workflowChecks,
} from "../booking-requests/inquiry-workflow-scope.js";
import { quotationAddons } from "../quotations/quotation-addons.js";
import { basePrice, quotationItems } from "../quotations/quotation-context.js";

type Viewer = {
  organizerId: string;
  bookingId: string;
  actorId: string;
  inquiryOnly: boolean;
};

async function findBooking(
  trx: Transaction<DB>,
  viewer: Viewer,
  lock: boolean,
) {
  const booking = await selectSubmittedBookings(trx)
    .where("id", "=", viewer.bookingId)
    .where("organizer_id", "=", viewer.organizerId)
    .$if(viewer.inquiryOnly, (query) =>
      query.where("submission_key", "is not", null),
    )
    .$if(lock, (query) => query.forUpdate())
    .executeTakeFirst();

  if (!booking) return serviceError("Inquiry not found", 404);

  if (viewer.inquiryOnly)
    return serviceError("Organizer management access required", 403);

  const manager = await trx
    .selectFrom("organizer_memberships")
    .select("role")
    .where("organizer_id", "=", viewer.organizerId)
    .where("user_id", "=", viewer.actorId)
    .where(activeOrganizerManager("organizer_memberships"))
    .$if(lock, (query) => query.forShare())
    .executeTakeFirst();

  return manager
    ? booking
    : serviceError("Organizer management access required", 403);
}

type Booking = Exclude<
  Awaited<ReturnType<typeof findBooking>>,
  { status: 403 | 404 }
>;

function summarizeQuote(row: Selectable<Quotations>) {
  return {
    id: row.id,
    version: row.version,
    currency: row.currency,
    totalMinor: row.total_amount_minor,
    baseMinor: row.base_amount_minor,
    items: quotationItems(row.items).map((item) => ({
      description: item.description,
      amountMinor: item.amountMinor,
      direction: item.direction,
      eventDayId: item.eventDayId,
    })),
    scope: row.event_scope ? eventScopeSchema.parse(row.event_scope) : null,
  };
}

function manualPricing(items: ReturnType<typeof quotationItems>) {
  return items
    .filter((item) => !item.addon && !item.serviceId)
    .map((item) => ({
      id: item.id.toLowerCase(),
      description: item.description,
      amountMinor: item.amountMinor,
      direction: item.direction,
      kind: item.kind,
      eventDayId: item.eventDayId?.toLowerCase() ?? null,
    }));
}

export async function inquiryQuotationBlocker(
  trx: Transaction<DB>,
  booking: Booking,
  quote: Selectable<Quotations> | undefined,
  pkg: Selectable<Packages> | undefined,
  draft: unknown,
  lock: boolean,
) {
  if (!quote?.event_scope) return "Send the itemized quote.";

  const snapshot = eventScopeSchema.parse(quote.event_scope);
  const items = quotationItems(quote.items);
  const draftQuote = draft ? privateDraftSchema.safeParse(draft) : null;

  if (
    booking.dates_are_alternatives ||
    pkg?.archived_at ||
    (pkg?.id ?? null) !== quote.offered_package_id ||
    (pkg ? basePrice(pkg.price) : 0) !== quote.base_amount_minor ||
    quotationScopeRevision(snapshot) !==
      quotationScopeRevision(
        await quotationEventScope(trx, booking, pkg, snapshot.terms),
      ) ||
    !isDeepStrictEqual(
      items.filter((item) => item.addon),
      await quotationAddons(trx, booking, pkg, lock),
    ) ||
    (draftQuote &&
      (!draftQuote.success ||
        (draftQuote.data.terms?.trim() || null) !==
          (snapshot.terms?.trim() || null) ||
        !isDeepStrictEqual(
          manualPricing(draftQuote.data.items),
          manualPricing(items),
        )))
  ) {
    return "Send a revised quote.";
  }

  return null;
}

async function loadReview(
  trx: Transaction<DB>,
  booking: Booking,
  lock: boolean,
) {
  const target = { bookingId: booking.id, organizerId: booking.organizer_id };
  const [workflow, event, quote] = await Promise.all([
    trx
      .selectFrom("inquiry_workflows")
      .select([
        "closed_at",
        "follow_up_action",
        sql<string | null>`follow_up_due_on::text`.as("due_on"),
        sql<unknown>`details -> 'quotationDraft'`.as("quotation_draft"),
      ])
      .where("booking_request_id", "=", booking.id)
      .where("organizer_id", "=", booking.organizer_id)
      .executeTakeFirst(),
    trx
      .selectFrom("inquiry_event_briefs")
      .select([
        "confirmed_at",
        "confirmed_by",
        "quotation_id",
        "tasks",
        "budget_revision",
      ])
      .where("booking_request_id", "=", booking.id)
      .where("organizer_id", "=", booking.organizer_id)
      .executeTakeFirst(),
    latestDeliveredQuoteData(trx, booking.id),
  ]);
  const readOnly = Boolean(
    workflowTerminalState(booking.status, {
      closed_at: workflow?.closed_at ?? null,
      confirmed_at: event?.confirmed_at ?? null,
    }),
  );

  const inquiryDetails = inquiryDetailsSchema.parse(booking.inquiry_details);
  const agreed = inquiryAgreedScopeSchema.parse(booking.agreed_details);
  const dayMap =
    !readOnly || event
      ? await listBookingEventDaysData(trx, [booking.id])
      : undefined;
  const bookingDays = dayMap?.get(booking.id) ?? [];
  const [checks, preferences, resolvedPackage] = readOnly
    ? ([[], undefined, undefined] as const)
    : await Promise.all([
        listInquiryChecks(trx, target),
        listEventServicesData(trx, [booking.id]),
        resolveBookingPackageData(trx, booking),
      ]);

  const pkg =
    lock && resolvedPackage
      ? await lockAnyPackageData(trx, resolvedPackage.id)
      : resolvedPackage;

  const days = bookingDays.filter((day) => day.status === "requested");

  const timeZone = booking.time_zone;
  const servicePreferences = preferences?.get(booking.id) ?? [];
  const resolvedDetails = resolvedWorkflowScope(
    {
      requestedServices: servicePreferences,
      inquiryDetails: { ...inquiryDetails, package: null },
      packageName: pkg?.name ?? null,
      timeZone,
    },
    agreed,
  );

  const context = {
    days,
    timeZone,
    resolvedDetails,
    servicePreferences,
    budgetPackage: pkg,
    hasVenuePreference: hasBookingVenuePreference(booking),
    budgetQuote: quote,
  };
  const availability = inquiryCheckAvailability(context);
  const currentChecks = visibleWorkflowChecks(
    context,
    workflowChecks(context, [...checks]),
  );

  const budgetCheck = currentChecks.find(({ group }) => group === "budget");

  const blockers: ConfirmationState["blockers"] = [];
  const quoteBlocker = readOnly
    ? null
    : !availability.available
      ? noInquiryPlanning
      : await inquiryQuotationBlocker(
          trx,
          booking,
          quote,
          pkg,
          workflow?.quotation_draft,
          lock,
        );

  if (!readOnly && !availability.available)
    blockers.push({ kind: "planning", message: noInquiryPlanning });

  if (!readOnly && availability.available) {
    if (booking.dates_are_alternatives)
      blockers.push({ kind: "planning", message: alternativeDatesBlocker });

    if (!days.length)
      blockers.push({
        kind: "planning",
        message: "Add an agreed event day in Planning.",
      });

    for (const day of days) {
      const dayChecks = currentChecks.filter((check) => check.dayId === day.id);

      const missing = dayChecks.find(
        (check) => check.blockedReason,
      )?.blockedReason;

      const pending = dayChecks.filter(
        (check) => check.status !== "works" || check.stale,
      ).length;

      if (missing || pending)
        blockers.push({
          kind: "day",
          dayId: day.id,
          date: day.date,
          message:
            missing ?? `${pending} ${pending === 1 ? "check" : "checks"} left`,
        });
    }

    if (quoteBlocker) blockers.push({ kind: "quote", message: quoteBlocker });
  }

  const budget = {
    agreed: resolvedDetails.budget ?? null,
    revision: event?.budget_revision ?? budgetRevision(context),
    reviewed: Boolean(
      event?.budget_revision ||
      (!quoteBlocker &&
        quote &&
        budgetCheck?.status === "works" &&
        !budgetCheck.stale),
    ),
  };
  const currentQuote = quote && !quoteBlocker ? summarizeQuote(quote) : null;

  const brief = event
    ? {
        confirmedAt: event.confirmed_at.toISOString(),
        timeZone,
        days: bookingDays.filter((day) => day.status !== "requested"),
        quotation:
          currentQuote?.id === event.quotation_id
            ? currentQuote
            : summarizeQuote(
                await trx
                  .selectFrom("quotations")
                  .selectAll()
                  .where("id", "=", event.quotation_id)
                  .where("booking_request_id", "=", booking.id)
                  .executeTakeFirstOrThrow(),
              ),
        tasks: event.tasks,
      }
    : null;

  return {
    days,
    event,
    workflow,
    budgetScope: feasibilityScope(context, "budget", null),
    state: confirmationStateSchema.parse({
      canConfirm: !readOnly && blockers.length === 0 && budget.reviewed,
      readOnly,
      dayCount: readOnly
        ? (brief?.quotation.scope?.days.length ?? 0)
        : days.length,
      blockers,
      currentQuote,
      budget,
      brief,
    }),
  };
}

export function getInquiryConfirmation(db: Kysely<DB>, viewer: Viewer) {
  return db
    .transaction()
    .setIsolationLevel("repeatable read")
    .setAccessMode("read only")
    .execute(async (trx) => {
      const booking = await findBooking(trx, viewer, false);

      if ("message" in booking) return booking;

      return (await loadReview(trx, booking, false)).state;
    });
}

function reviewConflict(state: ConfirmationState, input: ConfirmInquiryInput) {
  if (state.readOnly)
    return serviceError("Only an open inquiry can be confirmed", 409);

  if (!state.currentQuote || state.currentQuote.id !== input.quotationId)
    return serviceError(
      "Issue and review a current quotation before confirming.",
      409,
    );

  if (state.budget.revision !== input.budgetRevision)
    return serviceError(
      "The budget review changed. Reload and review the current quotation.",
      409,
    );

  return null;
}

export function saveInquiryBudgetReview(
  db: Kysely<DB>,
  viewer: Viewer,
  input: SaveInquiryBudgetReviewInput,
) {
  return db.transaction().execute(async (trx) => {
    const booking = await findBooking(trx, viewer, true);

    if ("message" in booking) return booking;

    const { state, budgetScope } = await loadReview(trx, booking, true);
    const conflict = reviewConflict(state, input);

    if (conflict) return conflict;

    if (state.budget.reviewed !== input.reviewed) {
      const { now } = await sql<{ now: Date }>`select clock_timestamp() as now`
        .execute(trx)
        .then(({ rows }) => rows[0]!);

      await recordInquiryCheck(
        trx,
        viewer,
        {
          group: "budget",
          dayId: null,
          status: input.reviewed ? "works" : "unchecked",
          scope: budgetScope,
          stale: false,
          checkedAt: input.reviewed ? now.toISOString() : null,
          checkedBy: input.reviewed ? viewer.actorId : null,
          note: null,
        },
        viewer.actorId,
      );
      await touchBookingRevisionData(trx, booking.id);
    }

    return {
      ...state,
      canConfirm: state.blockers.length === 0 && input.reviewed,
      budget: { ...state.budget, reviewed: input.reviewed },
    };
  });
}

export function confirmInquiry(
  db: Kysely<DB>,
  viewer: Viewer,
  input: ConfirmInquiryInput,
) {
  return db.transaction().execute(async (trx) => {
    const booking = await findBooking(trx, viewer, true);

    if ("message" in booking) return booking;

    const { state, event, days, workflow } = await loadReview(
      trx,
      booking,
      true,
    );

    if (event) {
      if (
        event.quotation_id !== input.quotationId ||
        event.confirmed_by !== viewer.actorId ||
        event.budget_revision !== input.budgetRevision
      )
        return serviceError(
          "This inquiry already has a confirmed event brief",
          409,
        );

      return state;
    }

    const conflict = reviewConflict(state, input);

    if (conflict) return conflict;

    if (state.blockers.length)
      return serviceError(
        state.blockers
          .map((blocker) =>
            blocker.kind === "day"
              ? `${blocker.date}: ${blocker.message}`
              : blocker.message,
          )
          .join(" "),
        409,
      );

    if (!state.budget.reviewed)
      return serviceError("Review the budget first.", 409);

    const tasks = workflow?.follow_up_action
      ? [{ action: workflow.follow_up_action, dueOn: workflow.due_on }]
      : [];

    await trx
      .insertInto("inquiry_event_briefs")
      .values({
        organizer_id: viewer.organizerId,
        booking_request_id: booking.id,
        quotation_id: input.quotationId,
        confirmed_by: viewer.actorId,
        tasks: JSON.stringify(tasks),
        budget_revision: input.budgetRevision,
      })
      .execute();

    await savePackageDayDefaults(trx, booking, days);

    const scheduled = await trx
      .updateTable("event_days")
      .set({ status: "scheduled", updated_at: sql<Date>`clock_timestamp()` })
      .where("booking_request_id", "=", booking.id)
      .where(
        "id",
        "in",
        days.map(({ id }) => id),
      )
      .where("status", "=", "requested")
      .executeTakeFirstOrThrow();

    if (scheduled.numUpdatedRows !== BigInt(days.length))
      throw new Error("Confirmation could not schedule every requested day");

    await touchBookingRevisionData(trx, booking.id);
    await postInquiryMilestone(trx, {
      ...viewer,
      kind: "booking_confirmed",
      body: `Booking confirmed for quotation version ${state.currentQuote!.version}.`,
    });

    return (await loadReview(trx, booking, false)).state;
  });
}
