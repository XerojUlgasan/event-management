import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { listBookingEventDaysData } from "../../data/booking-requests/list-booking-event-days.js";
import { resolveBookingPackageData } from "../../data/booking-requests/resolve-booking-package.js";
import { lockAnyPackageData } from "../../data/booking-requests/lock-any-package.js";
import { touchBookingRevisionData } from "../../data/booking-requests/booking-revision.js";
import { listInquiryChecks } from "../../data/booking-requests/inquiry-workflow-records.js";
import { listEventServicesData } from "../../data/booking-requests/list-event-services.js";
import {
  quotationEventScope,
  quotationScopeRevision,
} from "../../data/booking-requests/quotation-event-scope.js";
import { inquiryAgreedScopeSchema } from "@event-management/contracts/inquiry-workflow";
import { inquiryDetailsSchema } from "@event-management/contracts/organizer-inquiry";
import {
  inquiryCheckLabels,
  resolvedWorkflowScope,
  workflowChecks,
} from "../booking-requests/inquiry-workflow-scope.js";
import { requestedDayTimesError } from "../booking-requests/requested-day-times.js";
import { quotationAddons } from "../quotations/quotation-addons.js";
import { basePrice } from "../quotations/quotation-context.js";
import { quotationItems } from "../quotations/quotation-context.js";
import {
  confirmationRuleSchema,
  confirmationStateSchema,
  eventScopeSchema,
  type ConfirmInquiryInput,
  type SaveConfirmationRuleInput,
} from "@event-management/contracts/inquiry-confirmation";
import { sql, type Kysely, type Transaction, type Selectable } from "kysely";
import { z } from "zod";
import type { BookingRequests, DB, Quotations } from "../../db/types.js";
import { activeOrganizerManager } from "../../data/auth/can-admin-access-organizer.js";
import { latestDeliveredQuoteData } from "../../data/quotations/list-quotations.js";
import { postInquiryMilestone } from "../../data/messages/post-inquiry-milestone.js";
import { serviceError } from "../../utils/service-result.js";

type Viewer = {
  organizerId: string;
  bookingId: string;
  actorId: string;
  inquiryOnly: boolean;
};

function eligibleBooking(db: Kysely<DB>, viewer: Viewer) {
  let query = db
    .selectFrom("booking_requests")
    .selectAll()
    .where("id", "=", viewer.bookingId)
    .where("organizer_id", "=", viewer.organizerId)
    .where("submitted_at", "is not", null);

  if (viewer.inquiryOnly) query = query.where("submission_key", "is not", null);

  return query;
}

function membership(db: Kysely<DB>, viewer: Viewer) {
  return db
    .selectFrom("organizer_memberships")
    .select("role")
    .where("organizer_id", "=", viewer.organizerId)
    .where("user_id", "=", viewer.actorId)
    .where(activeOrganizerManager("organizer_memberships"));
}

const storedRuleSchema = confirmationRuleSchema
  .extend({
    authority: confirmationRuleSchema.shape.authority.nullable(),
    evidencePrompt: confirmationRuleSchema.shape.evidencePrompt.nullable(),
    revision: z.uuid(),
  })
  .nullable();

function organizerRule(db: Kysely<DB>, organizerId: string) {
  return db
    .selectFrom("organizers")
    .select("confirmation_rule")
    .where("id", "=", organizerId);
}

function summarizeQuote(row: Selectable<Quotations>) {
  return {
    id: row.id,
    version: row.version,
    currency: row.currency,
    totalMinor: row.total_amount_minor,
    baseMinor: row.base_amount_minor,
    items: quotationItems(row.items).map(
      ({ description, amountMinor, direction }) => ({
        description,
        amountMinor,
        direction,
      }),
    ),
    scope: row.event_scope ? eventScopeSchema.parse(row.event_scope) : null,
  };
}

async function dayAndQuotationBlockers(
  trx: Transaction<DB>,
  booking: Selectable<BookingRequests>,
  quote: Selectable<Quotations> | undefined,
  lockPackage: boolean,
) {
  const target = { bookingId: booking.id, organizerId: booking.organizer_id };
  const [daysByBooking, checks, preferences] = await Promise.all([
    listBookingEventDaysData(trx, [booking.id]),
    listInquiryChecks(trx, target),
    listEventServicesData(trx, [booking.id]),
  ]);

  const days = (daysByBooking.get(booking.id) ?? []).filter(
    (day) => day.status === "requested",
  );

  const timeZone = booking.time_zone!;
  const blockers: string[] = [];

  if (booking.dates_are_alternatives)
    blockers.push("Resolve alternative dates in Planning.");

  if (!days.length) blockers.push("Add an agreed event day in Planning.");

  for (const day of days) {
    if (!day.startsAt || !day.endsAt)
      blockers.push(`${day.date}: enter both start and end times.`);
    else {
      const invalid = requestedDayTimesError(
        day.date,
        day.startsAt,
        day.endsAt,
        timeZone,
      );

      if (invalid) blockers.push(`${day.date}: ${invalid}.`);
    }
  }

  const resolvedPackage = await resolveBookingPackageData(trx, booking);
  const pkg =
    lockPackage && resolvedPackage
      ? await lockAnyPackageData(trx, resolvedPackage.id)
      : resolvedPackage;
  const servicePreferences = preferences.get(booking.id) ?? [];
  const inquiryDetails = inquiryDetailsSchema.parse(booking.inquiry_details);
  const resolvedDetails = resolvedWorkflowScope(
    {
      requestedServices: servicePreferences,
      inquiryDetails: { ...inquiryDetails, package: null },
      packageName: pkg?.name ?? null,
      timeZone,
    },
    inquiryAgreedScopeSchema.parse(booking.agreed_details),
  );

  for (const check of workflowChecks(
    { days, timeZone, resolvedDetails, servicePreferences, budgetPackage: pkg },
    checks,
  )) {
    if (check.status === "works" && !check.stale) continue;

    const day = days.find(({ id }) => id === check.dayId);

    const label = inquiryCheckLabels[check.group].toLowerCase();
    const nextStep = check.stale
      ? `Recheck the ${label} after the changes.`
      : check.status === "issue"
        ? `Resolve the ${label} issue.`
        : `Review the ${label}.`;
    blockers.push(day ? `${day.date}: ${nextStep}` : nextStep);
  }

  if (!quote?.event_scope) {
    blockers.push("Issue a quotation for the current plan.");
  } else {
    const snapshot = eventScopeSchema.parse(quote.event_scope);

    if (
      !pkg ||
      pkg.archived_at ||
      pkg.id !== quote.offered_package_id ||
      basePrice(pkg.price) !== quote.base_amount_minor ||
      quotationScopeRevision(snapshot) !==
        quotationScopeRevision(
          await quotationEventScope(trx, booking, pkg, snapshot.terms),
        ) ||
      !isDeepStrictEqual(
        quotationItems(quote.items).filter((item) => item.addon),
        await quotationAddons(trx, booking, pkg, lockPackage),
      )
    ) {
      blockers.push(
        "The issued quotation is out of date. Issue a revision for the current plan.",
      );
    }
  }

  return { blockers, days };
}

async function state(trx: Transaction<DB>, viewer: Viewer) {
  const booking = await eligibleBooking(trx, viewer).executeTakeFirst();

  if (!booking) return serviceError("Inquiry not found", 404);

  if (viewer.inquiryOnly)
    return serviceError("Organizer management access required", 403);

  const manager = await membership(trx, viewer).executeTakeFirst();

  if (!manager)
    return serviceError("Organizer management access required", 403);

  const organizer = await organizerRule(
    trx,
    viewer.organizerId,
  ).executeTakeFirstOrThrow();
  const policy = storedRuleSchema.parse(organizer.confirmation_rule);
  const workflow = await trx
    .selectFrom("inquiry_workflows")
    .select("closed_at")
    .where("booking_request_id", "=", booking.id)
    .executeTakeFirst();
  const quote = await latestDeliveredQuoteData(trx, booking.id);
  const event = await trx
    .selectFrom("inquiry_event_briefs")
    .select(["confirmed_at", "quotation_id", "evidence", "tasks"])
    .where("booking_request_id", "=", booking.id)
    .where("organizer_id", "=", viewer.organizerId)
    .executeTakeFirst();
  const rule = policy?.authority ? confirmationRuleSchema.parse(policy) : null;
  const quoteSummary = quote ? summarizeQuote(quote) : null;
  const authorized =
    !!rule && (manager.role === "owner" || rule.authority === "owner_or_admin");

  const open =
    !event &&
    !workflow?.closed_at &&
    !["declined", "cancelled"].includes(booking.status);
  const { blockers } = open
    ? await dayAndQuotationBlockers(trx, booking, quote, false)
    : { blockers: [] };

  return confirmationStateSchema.parse({
    rule,
    ruleRevision: policy?.revision ?? null,
    canManageRule: manager.role === "owner",
    canConfirm: authorized && open && blockers.length === 0,
    blockers,
    currentQuote: quoteSummary,
    brief: event
      ? {
          quotation:
            event.quotation_id === quote?.id
              ? quoteSummary
              : summarizeQuote(
                  await trx
                    .selectFrom("quotations")
                    .selectAll()
                    .where("id", "=", event.quotation_id)
                    .where("booking_request_id", "=", booking.id)
                    .executeTakeFirstOrThrow(),
                ),
          confirmedAt: event.confirmed_at.toISOString(),
          evidence: event.evidence,
          tasks: event.tasks,
        }
      : null,
  });
}

export function getInquiryConfirmation(db: Kysely<DB>, viewer: Viewer) {
  return db
    .transaction()
    .setIsolationLevel("repeatable read")
    .setAccessMode("read only")
    .execute((trx) => state(trx, viewer));
}

export function saveInquiryConfirmationRule(
  db: Kysely<DB>,
  viewer: Viewer,
  input: SaveConfirmationRuleInput,
) {
  return db.transaction().execute(async (trx) => {
    if (!(await eligibleBooking(trx, viewer).executeTakeFirst()))
      return serviceError("Inquiry not found", 404);

    const organizer = await organizerRule(trx, viewer.organizerId)
      .forNoKeyUpdate()
      .executeTakeFirstOrThrow();
    const member = await membership(trx, viewer).forShare().executeTakeFirst();

    if (viewer.inquiryOnly || member?.role !== "owner")
      return serviceError(
        "Only the active business owner can change this rule",
        403,
      );

    const old = storedRuleSchema.parse(organizer.confirmation_rule);

    if ((old?.revision ?? null) !== input.expectedRevision)
      return serviceError(
        "The confirmation rule changed. Reload before saving",
        409,
      );

    await trx
      .updateTable("organizers")
      .set({
        confirmation_rule: sql`jsonb_build_object(
          'authority', ${input.rule?.authority ?? null}::text,
          'evidencePrompt', ${input.rule?.evidencePrompt ?? null}::text,
          'updatedBy', ${viewer.actorId}::uuid,
          'updatedAt', to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
          'revision', gen_random_uuid()
        )`,
      })
      .where("id", "=", viewer.organizerId)
      .execute();

    return state(trx, viewer);
  });
}

export function confirmInquiry(
  db: Kysely<DB>,
  viewer: Viewer,
  input: ConfirmInquiryInput,
) {
  const requestDigest = createHash("sha256")
    .update(JSON.stringify(input))
    .digest("hex");

  return db.transaction().execute(async (trx) => {
    const booking = await eligibleBooking(trx, viewer)
      .forUpdate()
      .executeTakeFirst();

    if (!booking) return serviceError("Inquiry not found", 404);

    const member = await membership(trx, viewer).forShare().executeTakeFirst();

    if (viewer.inquiryOnly || !member)
      return serviceError("Organizer management access required", 403);

    const existing = await trx
      .selectFrom("inquiry_event_briefs")
      .select([
        "quotation_id",
        "confirmed_by",
        sql<string | null>`rule_snapshot ->> 'requestDigest'`.as(
          "request_digest",
        ),
      ])
      .where("organizer_id", "=", viewer.organizerId)
      .where("booking_request_id", "=", booking.id)
      .executeTakeFirst();

    if (existing) {
      if (
        existing.quotation_id !== input.quotationId ||
        existing.confirmed_by !== viewer.actorId ||
        existing.request_digest !== requestDigest
      )
        return serviceError(
          "This inquiry already has a confirmed event brief",
          409,
        );

      return state(trx, viewer);
    }

    const organizer = await organizerRule(trx, viewer.organizerId)
      .forShare()
      .executeTakeFirstOrThrow();
    const policy = storedRuleSchema.parse(organizer.confirmation_rule);

    if (
      !policy?.authority ||
      !policy.evidencePrompt ||
      policy.revision !== input.ruleRevision
    )
      return serviceError(
        "Review the current confirmation rule before confirming",
        409,
      );

    if (policy.authority === "owner" && member.role !== "owner")
      return serviceError("This rule requires the business owner", 403);

    const workflow = await trx
      .selectFrom("inquiry_workflows")
      .select([
        "closed_at",
        "follow_up_action",
        sql<string | null>`follow_up_due_on::text`.as("due_on"),
      ])
      .where("booking_request_id", "=", booking.id)
      .forUpdate()
      .executeTakeFirst();

    if (
      workflow?.closed_at ||
      ["declined", "cancelled"].includes(booking.status)
    )
      return serviceError("Only an open inquiry can be confirmed", 409);

    const issued = await latestDeliveredQuoteData(trx, booking.id);

    if (!issued || issued.id !== input.quotationId || !issued.event_scope)
      return serviceError(
        "Issue and review a current quotation with its event scope before confirming",
        409,
      );

    const { blockers, days } = await dayAndQuotationBlockers(
      trx,
      booking,
      issued,
      true,
    );

    if (blockers.length) return serviceError(blockers.join(" "), 409);

    const tasks = [...input.tasks];

    if (
      workflow?.follow_up_action &&
      !tasks.some(
        (t) =>
          t.action === workflow.follow_up_action && t.dueOn === workflow.due_on,
      )
    )
      tasks.push({ action: workflow.follow_up_action, dueOn: workflow.due_on });

    await trx
      .insertInto("inquiry_event_briefs")
      .values({
        organizer_id: viewer.organizerId,
        booking_request_id: booking.id,
        quotation_id: issued.id,
        confirmed_by: viewer.actorId,
        evidence: input.evidence,
        tasks: JSON.stringify(tasks),
        rule_snapshot: JSON.stringify({
          authority: policy.authority,
          evidencePrompt: policy.evidencePrompt,
          revision: policy.revision,
          requestDigest,
        }),
      })
      .execute();
    await trx
      .updateTable("event_days")
      .set({ status: "scheduled", updated_at: sql<Date>`clock_timestamp()` })
      .where("booking_request_id", "=", booking.id)
      .where(
        "id",
        "in",
        days.map(({ id }) => id),
      )
      .where("status", "=", "requested")
      .execute();
    await touchBookingRevisionData(trx, booking.id);

    await postInquiryMilestone(trx, {
      ...viewer,
      kind: "booking_confirmed",
      body: `Booking confirmed for quotation version ${issued.version}.`,
    });

    return state(trx, viewer);
  });
}
