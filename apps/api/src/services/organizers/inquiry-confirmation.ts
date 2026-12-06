import { quotationItems } from "../quotations/quotation-context.js";
import {
  confirmationRuleSchema,
  confirmationStateSchema,
  eventScopeSchema,
  type ConfirmInquiryInput,
  type SaveConfirmationRuleInput,
} from "@event-management/contracts/inquiry-confirmation";
import { sql, type Kysely, type Transaction, type Selectable } from "kysely";
import type { DB, Quotations } from "../../db/types.js";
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
    .select(["id", "status"])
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

async function state(trx: Transaction<DB>, viewer: Viewer) {
  const booking = await eligibleBooking(trx, viewer).executeTakeFirst();

  if (!booking) return serviceError("Inquiry not found", 404);

  if (viewer.inquiryOnly)
    return serviceError("Organizer management access required", 403);

  const manager = await membership(trx, viewer).executeTakeFirst();

  if (!manager)
    return serviceError("Organizer management access required", 403);

  const policy = await trx
    .selectFrom("organizer_confirmation_rules")
    .selectAll()
    .where("organizer_id", "=", viewer.organizerId)
    .executeTakeFirst();
  const workflow = await trx
    .selectFrom("inquiry_workflows")
    .select(["closed_at", "confirmed_at"])
    .where("booking_request_id", "=", booking.id)
    .executeTakeFirst();
  const quote = await latestDeliveredQuoteData(trx, booking.id);
  const event = await trx
    .selectFrom("inquiry_event_briefs")
    .select(["confirmed_at", "quotation_id", "evidence", "tasks"])
    .where("booking_request_id", "=", booking.id)
    .where("organizer_id", "=", viewer.organizerId)
    .executeTakeFirst();
  const rule = policy?.authority
    ? confirmationRuleSchema.parse({
        authority: policy.authority,
        evidencePrompt: policy.evidence_prompt,
      })
    : null;
  const quoteSummary = quote ? summarizeQuote(quote) : null;
  const authorized =
    !!rule && (manager.role === "owner" || rule.authority === "owner_or_admin");

  return confirmationStateSchema.parse({
    rule,
    ruleRevision: policy?.revision ?? null,
    canManageRule: manager.role === "owner",
    canConfirm:
      authorized &&
      !!quoteSummary?.scope &&
      !event &&
      !workflow?.closed_at &&
      !workflow?.confirmed_at &&
      !["declined", "cancelled"].includes(booking.status),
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

    // Serialize first-time configuration too, when a rule row does not exist yet.
    await trx
      .selectFrom("organizers")
      .select("id")
      .where("id", "=", viewer.organizerId)
      .forUpdate()
      .executeTakeFirstOrThrow();
    const member = await membership(trx, viewer).forShare().executeTakeFirst();

    if (viewer.inquiryOnly || member?.role !== "owner")
      return serviceError(
        "Only the active business owner can change this rule",
        403,
      );

    const old = await trx
      .selectFrom("organizer_confirmation_rules")
      .select("revision")
      .where("organizer_id", "=", viewer.organizerId)
      .executeTakeFirst();

    if ((old?.revision ?? null) !== input.expectedRevision)
      return serviceError(
        "The confirmation rule changed. Reload before saving",
        409,
      );

    const values = {
      authority: input.rule?.authority ?? null,
      evidence_prompt: input.rule?.evidencePrompt ?? null,
      updated_by: viewer.actorId,
      updated_at: sql<Date>`clock_timestamp()`,
      revision: sql<string>`gen_random_uuid()`,
    };
    await trx
      .insertInto("organizer_confirmation_rules")
      .values({ organizer_id: viewer.organizerId, ...values })
      .onConflict((oc) => oc.column("organizer_id").doUpdateSet(values))
      .execute();

    return state(trx, viewer);
  });
}

export function confirmInquiry(
  db: Kysely<DB>,
  viewer: Viewer,
  input: ConfirmInquiryInput,
) {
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
      .select(["quotation_id", "confirmed_by", "evidence"])
      .where("organizer_id", "=", viewer.organizerId)
      .where("booking_request_id", "=", booking.id)
      .executeTakeFirst();

    if (existing) {
      if (
        existing.quotation_id !== input.quotationId ||
        existing.confirmed_by !== viewer.actorId ||
        existing.evidence !== input.evidence
      )
        return serviceError(
          "This inquiry already has a confirmed event brief",
          409,
        );

      return state(trx, viewer);
    }

    const policy = await trx
      .selectFrom("organizer_confirmation_rules")
      .selectAll()
      .where("organizer_id", "=", viewer.organizerId)
      .forShare()
      .executeTakeFirst();

    if (
      !policy?.authority ||
      !policy.evidence_prompt ||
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
        "confirmed_at",
        "follow_up_action",
        sql<string | null>`follow_up_due_on::text`.as("due_on"),
      ])
      .where("booking_request_id", "=", booking.id)
      .forUpdate()
      .executeTakeFirst();

    if (
      workflow?.closed_at ||
      workflow?.confirmed_at ||
      ["declined", "cancelled"].includes(booking.status)
    )
      return serviceError("Only an open inquiry can be confirmed", 409);

    const issued = await latestDeliveredQuoteData(trx, booking.id);

    if (!issued || issued.id !== input.quotationId || !issued.event_scope)
      return serviceError(
        "Issue and review a current quotation with its event scope before confirming",
        409,
      );

    const tasks = [...input.tasks];

    if (
      workflow?.follow_up_action &&
      !tasks.some(
        (t) =>
          t.action === workflow.follow_up_action && t.dueOn === workflow.due_on,
      )
    )
      tasks.push({ action: workflow.follow_up_action, dueOn: workflow.due_on });

    const event = await trx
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
          evidencePrompt: policy.evidence_prompt,
          revision: policy.revision,
        }),
      })
      .returning("confirmed_at")
      .executeTakeFirstOrThrow();
    await trx
      .insertInto("inquiry_workflows")
      .values({
        organizer_id: viewer.organizerId,
        booking_request_id: booking.id,
        confirmed_at: event.confirmed_at,
      })
      .onConflict((oc) =>
        oc
          .column("booking_request_id")
          .doUpdateSet({ confirmed_at: event.confirmed_at }),
      )
      .execute();
    await postInquiryMilestone(trx, {
      ...viewer,
      kind: "booking_confirmed",
      body: `Booking confirmed for quotation version ${issued.version}.`,
    });

    return state(trx, viewer);
  });
}
