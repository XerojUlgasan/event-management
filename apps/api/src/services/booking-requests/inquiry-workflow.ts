import { isDeepStrictEqual } from "node:util";
import { businessInformationSchema } from "@event-management/contracts/business-information";
import {
  inquiryWorkflowHistorySchema,
  saveInquiryWorkflowSchema,
  type InquiryWorkflow,
  type InquiryWorkflowAction,
  type SaveInquiryWorkflow,
} from "@event-management/contracts/inquiry-workflow";
import { sql, type Kysely, type Transaction } from "kysely";
import { createAuditEventData } from "../../data/audit/create-audit-event.js";
import {
  bookingRevision,
  nextBookingRevision,
} from "../../data/booking-requests/booking-revision.js";
import {
  listInquiryChecks,
  listInquiryConsultations,
  markStaleInquiryChecks,
  recordInquiryCheck,
  writeInquiryConsultation,
} from "../../data/booking-requests/inquiry-workflow-records.js";
import { findBookingRequestData } from "../../data/booking-requests/find-booking-request.js";
import { selectSubmittedBookings } from "../../data/booking-requests/select-submitted-bookings.js";
import { selectInquiryWorkflow } from "../../data/inquiries/select-inquiry-workflow.js";
import { workflowTerminalState } from "../../data/inquiries/terminal-state.js";
import { postInquiryMilestone } from "../../data/messages/post-inquiry-milestone.js";
import type { DB } from "../../db/types.js";
import { organizerAssistantPredicate } from "../../utils/ai-handoff.js";
import { bookingRequestDtos } from "./booking-request-response.js";
import {
  feasibilityScope,
  inquiryCheckLabels,
  inquiryScopeLabels,
  scopeDetail,
  submittedWorkflowScope,
  resolvedWorkflowScope,
  workflowChecks,
} from "./inquiry-workflow-scope.js";
import {
  applyConsultation,
  conflict,
  detailText,
  type PrivateUpdate,
} from "./inquiry-workflow-consultations.js";

type InquiryTarget = {
  organizerId: string;
  bookingId: string;
  storefrontOnly: boolean;
};

const historyPageSize = 20;

const checkStatus = { unchecked: "Unchecked", works: "Works", issue: "Issue" };

const closureReasons = {
  date_unavailable: "Date unavailable",
  client_declined: "Client declined",
  no_response: "No response",
  other: "Other",
};

const notFound = { error: "Inquiry not found", status: 404 } as const;

function scopedInquiry(db: Kysely<DB>, target: InquiryTarget) {
  return selectSubmittedBookings(db)
    .where("organizer_id", "=", target.organizerId)
    .where("id", "=", target.bookingId)
    .$if(target.storefrontOnly, (qb) =>
      qb.where("submission_key", "is not", null),
    );
}

type BookingRow = NonNullable<
  Awaited<ReturnType<typeof findBookingRequestData>>
>;

async function loadWorkflow(db: Kysely<DB>, booking: BookingRow) {
  const target = { organizerId: booking.organizer_id, bookingId: booking.id };
  const [row, profile, [brief], savedChecks, consultations] = await Promise.all(
    [
      selectInquiryWorkflow(db, booking.id)
        .select([
          "workflow.revision",
          "workflow.closed_at",
          "workflow.follow_up_action",
          "workflow.follow_up_time_zone",
          "brief.confirmed_at",
          sql<
            string | null
          >`to_char(workflow.follow_up_due_on, 'YYYY-MM-DD')`.as("due_on"),
        ])
        .executeTakeFirst(),
      db
        .selectFrom("business_information")
        .select("information")
        .where("organizer_id", "=", booking.organizer_id)
        .where("id", "=", 1)
        .executeTakeFirst(),
      bookingRequestDtos(db, [booking]),
      listInquiryChecks(db, target),
      listInquiryConsultations(db, target),
    ],
  );
  const zone = businessInformationSchema.shape.hours.safeParse(
    (profile?.information as { hours?: unknown } | undefined)?.hours,
  );
  const submittedScope = submittedWorkflowScope(brief!);
  const { agreedDetails, resolvedDetails } = brief!;

  const state: InquiryWorkflow = {
    revision: row?.revision ?? 0,
    bookingRevision: booking.revision,
    terminalState: workflowTerminalState(booking.status, row),
    closedAt: row?.closed_at?.toISOString() ?? null,
    confirmedAt: row?.confirmed_at?.toISOString() ?? null,
    timeZone: (zone.success && zone.data.timeZone) || "Asia/Manila",
    submittedScope,
    agreedDetails,
    resolvedDetails,
    checks: workflowChecks(brief!, submittedScope, agreedDetails, savedChecks),
    followUp:
      row?.follow_up_action && row.follow_up_time_zone
        ? {
            action: row.follow_up_action,
            dueOn: row.due_on,
            timeZone: row.follow_up_time_zone,
          }
        : null,
    consultations,
    history: [],
    historyNextCursor: null,
  };

  return { state, brief: brief! };
}

// Call after updating requested days or service offers under the booking lock.
// Only a manual recheck may replace the original snapshot or clear its flag.
export async function refreshInquiryCheckStaleness(
  trx: Transaction<DB>,
  bookingId: string,
) {
  const booking = await findBookingRequestData(trx, bookingId);

  if (!booking) return;

  const target = { organizerId: booking.organizer_id, bookingId };
  const checks = await listInquiryChecks(trx, target);

  if (!checks.some((check) => !check.stale && check.status !== "unchecked"))
    return;

  const [brief] = await bookingRequestDtos(trx, [booking]);
  const current = workflowChecks(
    brief!,
    submittedWorkflowScope(brief!),
    brief!.agreedDetails,
    checks,
  );
  await markStaleInquiryChecks(trx, target, current);
}

const historyAction = "inquiry.workflow_changed";
const historyEntityType = "booking_request";

const historyRevision = sql<number>`(metadata ->> 'revision')::integer`;

function inquiryHistory(db: Kysely<DB>, target: InquiryTarget) {
  return db
    .selectFrom("audit_events")
    .where("action", "=", sql.lit(historyAction))
    .where("entity_type", "=", sql.lit(historyEntityType))
    .where("organizer_id", "=", target.organizerId)
    .where("inquiry_workflow_booking_id", "=", target.bookingId);
}

async function loadHistory(
  db: Kysely<DB>,
  target: InquiryTarget,
  { state, brief }: Awaited<ReturnType<typeof loadWorkflow>>,
  before?: number,
) {
  const limit =
    before === undefined
      ? state.revision
      : Math.min(state.revision, before - 1);
  const rows = await inquiryHistory(db, target)
    .select([
      "id",
      "created_at",
      historyRevision.as("revision"),
      sql<string>`metadata ->> 'summary'`.as("summary"),
      sql<string | null>`metadata ->> 'note'`.as("note"),
      sql<unknown>`metadata -> 'scope'`.as("scope"),
    ])
    .where(historyRevision, "<=", limit)
    .orderBy(historyRevision, "desc")
    .limit(historyPageSize + 1)
    .execute();
  const page = rows.slice(0, historyPageSize);

  return {
    ...state,
    checks: state.checks.map((check) =>
      check.stale
        ? {
            ...check,
            currentScope: feasibilityScope(
              brief,
              state.submittedScope,
              state.agreedDetails,
              check.group,
            ),
          }
        : check,
    ),
    history: page.map((row) =>
      inquiryWorkflowHistorySchema.parse({
        id: row.id,
        at: row.created_at.toISOString(),
        summary: row.summary,
        note: row.note,
        scope: row.scope,
      }),
    ),
    historyNextCursor:
      rows.length > historyPageSize ? page.at(-1)!.revision : null,
  };
}

export async function getInquiryWorkflow(
  db: Kysely<DB>,
  target: InquiryTarget,
  before?: number,
) {
  return db
    .transaction()
    .setIsolationLevel("repeatable read")
    .execute(async (trx) => {
      const booking = await scopedInquiry(trx, target).executeTakeFirst();

      if (!booking) return notFound;

      const loaded = await loadWorkflow(trx, booking);

      return loadHistory(trx, target, loaded, before);
    });
}

function applyAction(
  { state, brief }: Awaited<ReturnType<typeof loadWorkflow>>,
  action: InquiryWorkflowAction,
  at: string,
): PrivateUpdate | ReturnType<typeof conflict> | null {
  switch (action.kind) {
    case "record_check": {
      const scope = feasibilityScope(
        brief,
        state.submittedScope,
        state.agreedDetails,
        action.group,
      );
      state.checks = state.checks.map((check) =>
        check.group === action.group
          ? {
              group: action.group,
              status: action.status,
              note: action.note,
              scope,
              stale: false,
              checkedAt: action.status === "unchecked" ? null : at,
            }
          : check,
      );

      return {
        summary: `${inquiryCheckLabels[action.group]} · ${checkStatus[action.status]}`,
        note: action.note,
        scope,
      };
    }
    case "record_agreement": {
      const previous = state.agreedDetails;
      const proposed = { ...previous, ...action.scope };

      const changed = (
        Object.keys(proposed) as (keyof typeof proposed)[]
      ).filter((key) => previous[key] !== proposed[key]);

      if (!changed.length) return null;

      const scope = changed.map((key) =>
        scopeDetail(inquiryScopeLabels[key], proposed[key]),
      );

      state.agreedDetails = proposed;
      state.resolvedDetails = resolvedWorkflowScope(
        brief,
        proposed,
        state.submittedScope,
      );
      state.checks = workflowChecks(
        brief,
        state.submittedScope,
        proposed,
        state.checks,
      );

      return {
        summary: "Agreed details updated",
        scope,
        milestone: {
          kind: "agreed_details_updated",
          body: `Event details agreed\n${detailText(scope)}`,
        },
      };
    }
    case "set_follow_up": {
      const wasSet = state.followUp !== null;
      state.followUp = {
        action: action.action,
        dueOn: action.dueOn,
        timeZone: state.timeZone,
      };

      return {
        summary: wasSet ? "Follow-up rescheduled" : "Follow-up set",
        note: action.action,
        scope: [scopeDetail("Due date", `${action.dueOn} (${state.timeZone})`)],
      };
    }
    case "complete_follow_up": {
      if (!state.followUp) return conflict("No follow-up is pending");

      const { action: task, dueOn, timeZone } = state.followUp;
      state.followUp = null;

      return {
        summary: "Follow-up completed",
        note: task,
        scope: [
          scopeDetail(
            "Due date",
            dueOn ? `${dueOn} (${timeZone})` : "Unscheduled",
          ),
        ],
      };
    }
    case "close": {
      state.closedAt = at;
      state.terminalState = "closed";
      state.followUp = null;

      return {
        summary: `Inquiry closed · ${closureReasons[action.reason]}`,
        note: action.note,
        milestone: {
          kind: "inquiry_closed",
          body: action.publicExplanation
            ? `Inquiry closed\n${action.publicExplanation}`
            : "Inquiry closed",
        },
      };
    }
    case "schedule_consultation":
    case "reschedule_consultation":
    case "cancel_consultation":
    case "record_consultation_outcome":
      return applyConsultation(state, action);
  }
}

async function persistWorkflow(
  trx: Transaction<DB>,
  target: InquiryTarget,
  state: InquiryWorkflow,
) {
  const details = {
    revision: state.revision,
    closed_at: state.closedAt,
    follow_up_action: state.followUp?.action ?? null,
    follow_up_due_on: state.followUp?.dueOn ?? null,
    follow_up_time_zone: state.followUp?.timeZone ?? null,
  };

  await trx
    .insertInto("inquiry_workflows")
    .values({
      booking_request_id: target.bookingId,
      organizer_id: target.organizerId,
      ...details,
    })
    .onConflict((oc) => oc.column("booking_request_id").doUpdateSet(details))
    .execute();
}

export async function saveInquiryWorkflow(
  db: Kysely<DB>,
  target: InquiryTarget,
  actorId: string,
  input: SaveInquiryWorkflow,
) {
  return db.transaction().execute(async (trx) => {
    // Customer reopens, quote sends, and confirmation use the same first lock.
    const booking = await scopedInquiry(trx, target)
      .forUpdate()
      .executeTakeFirst();

    if (!booking) return notFound;

    const loaded = await loadWorkflow(trx, booking);
    const { state } = loaded;
    const prior = await inquiryHistory(trx, target)
      .select(["actor_id", sql<unknown>`metadata -> 'request'`.as("request")])
      .where(
        sql<string>`(metadata ->> 'requestId')::uuid`,
        "=",
        input.requestId,
      )
      .executeTakeFirst();

    if (prior) {
      const priorRequest = saveInquiryWorkflowSchema.parse(prior.request);

      return prior.actor_id === actorId &&
        isDeepStrictEqual(priorRequest, input)
        ? loadHistory(trx, target, loaded)
        : conflict("Workflow request ID already used");
    }

    if (state.terminalState) return conflict("This inquiry is no longer open");

    if (state.revision !== input.expectedRevision)
      return conflict(
        "This inquiry changed. Reload its workflow and try again.",
      );

    if (
      (input.action.kind === "record_check" ||
        input.action.kind === "record_agreement") &&
      input.expectedBookingRevision !== booking.revision
    )
      return conflict(
        "The event brief changed. Reload the workflow before saving.",
      );

    const { now } = await sql<{ now: Date }>`select clock_timestamp() as now`
      .execute(trx)
      .then((result) => result.rows[0]!);

    const update = applyAction(loaded, input.action, now.toISOString());

    if (!update) return loadHistory(trx, target, loaded);

    if ("error" in update) return update;

    if (update.milestone) {
      const thread = await trx
        .selectFrom("conversations")
        .select("id")
        .where("booking_request_id", "=", target.bookingId)
        .where("organizer_id", "=", target.organizerId)
        .where("customer_id", "=", booking.customer_id)
        .where((eb) => eb.not(organizerAssistantPredicate("ai_handoff")))
        .forUpdate()
        .executeTakeFirst();

      if (!thread) return conflict("This inquiry has no customer thread");

      await postInquiryMilestone(trx, {
        ...target,
        actorId,
        ...update.milestone,
      });
    }

    if (
      input.action.kind === "record_agreement" ||
      input.action.kind === "close"
    ) {
      const revised = await trx
        .updateTable("booking_requests")
        .set({
          ...(input.action.kind === "record_agreement" && {
            agreed_details: JSON.stringify(state.agreedDetails),
          }),
          updated_at: nextBookingRevision,
        })
        .where("id", "=", target.bookingId)
        .where("organizer_id", "=", target.organizerId)
        .returning(bookingRevision.as("revision"))
        .executeTakeFirstOrThrow();
      state.bookingRevision = revised.revision;
    }

    state.revision++;
    await persistWorkflow(trx, target, state);

    if (input.action.kind === "record_check") {
      const { group } = input.action;

      const check = state.checks.find((item) => item.group === group)!;

      await recordInquiryCheck(trx, target, check, actorId);
    }

    await markStaleInquiryChecks(trx, target, state.checks);

    if (update.consultationChange) {
      await writeInquiryConsultation(
        trx,
        target,
        actorId,
        update.consultationChange,
        now,
      );
      state.consultations = await listInquiryConsultations(trx, target);
    }

    await createAuditEventData(trx, {
      organizer_id: target.organizerId,
      entity_id: target.bookingId,
      entity_type: historyEntityType,
      inquiry_workflow_booking_id: target.bookingId,
      actor_id: actorId,
      action: historyAction,
      metadata: JSON.stringify({
        revision: state.revision,
        requestId: input.requestId.toLowerCase(),
        request: input,
        summary: update.summary,
        note: update.note ?? null,
        scope: update.scope ?? [],
      }),
      created_at: now,
    });

    return loadHistory(trx, target, loaded);
  });
}
