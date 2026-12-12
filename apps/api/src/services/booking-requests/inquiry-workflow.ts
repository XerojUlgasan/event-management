import { isDeepStrictEqual } from "node:util";
import { businessInformationSchema } from "@event-management/contracts/business-information";
import {
  inquiryAgreedScopeSchema,
  inquiryCheckGroupSchema,
  inquiryCheckSchema,
  inquiryConsultationSchema,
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
  touchBookingRevisionData,
} from "../../data/booking-requests/booking-revision.js";
import type { findBookingRequestData } from "../../data/booking-requests/find-booking-request.js";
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
  type WorkflowScopeDetail,
} from "./inquiry-workflow-scope.js";

type InquiryTarget = {
  organizerId: string;
  bookingId: string;
  storefrontOnly: boolean;
};

type PrivateUpdate = {
  summary: string;
  note?: string | null;
  scope?: WorkflowScopeDetail[];
  milestone?: { kind: string; body: string };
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

const conflict = (error: string) => ({ error, status: 409 as const });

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
  const [row, profile, [brief]] = await Promise.all([
    selectInquiryWorkflow(db, booking.id)
      .select([
        "workflow.revision",
        "workflow.closed_at",
        "workflow.follow_up_action",
        "workflow.follow_up_time_zone",
        "brief.confirmed_at",
        sql<string | null>`to_char(workflow.follow_up_due_on, 'YYYY-MM-DD')`.as(
          "due_on",
        ),
        sql<unknown>`workflow.details -> 'agreedScope'`.as("agreed_scope"),
        sql<unknown>`workflow.details -> 'feasibilityChecks'`.as(
          "feasibility_checks",
        ),
        sql<unknown>`workflow.details -> 'consultation'`.as("consultation"),
      ])
      .executeTakeFirst(),
    db
      .selectFrom("business_information")
      .select("information")
      .where("organizer_id", "=", booking.organizer_id)
      .where("id", "=", 1)
      .executeTakeFirst(),
    bookingRequestDtos(db, [booking]),
  ]);
  const zone = businessInformationSchema.shape.hours.safeParse(
    (profile?.information as { hours?: unknown } | undefined)?.hours,
  );
  const submittedScope = submittedWorkflowScope(brief!);
  const agreedScope =
    row?.agreed_scope == null
      ? null
      : inquiryAgreedScopeSchema.parse(row.agreed_scope);
  const savedChecks = inquiryCheckSchema
    .array()
    .parse(row?.feasibility_checks ?? []);

  const scopeFor = (
    group: (typeof inquiryCheckGroupSchema.options)[number],
    agreed = agreedScope,
  ) => feasibilityScope(brief!, submittedScope, agreed, group);

  const state: InquiryWorkflow = {
    revision: row?.revision ?? 0,
    bookingRevision: booking.revision,
    terminalState: workflowTerminalState(booking.status, row),
    closedAt: row?.closed_at?.toISOString() ?? null,
    confirmedAt: row?.confirmed_at?.toISOString() ?? null,
    timeZone: (zone.success && zone.data.timeZone) || "Asia/Manila",
    submittedScope,
    agreedScope,
    checks: inquiryCheckGroupSchema.options.map((group) => {
      const scope = scopeFor(group);

      const saved = savedChecks.find((entry) => entry.group === group);

      if (!saved)
        return {
          group,
          scope,
          status: "unchecked",
          checkedAt: null,
          note: null,
          stale: false,
        };

      if (saved.status === "unchecked")
        return { ...saved, scope, stale: false };

      const stale = saved.stale || !isDeepStrictEqual(saved.scope, scope);

      return { ...saved, stale };
    }),
    followUp:
      row?.follow_up_action && row.follow_up_time_zone
        ? {
            action: row.follow_up_action,
            dueOn: row.due_on,
            timeZone: row.follow_up_time_zone,
          }
        : null,
    consultation:
      row?.consultation == null
        ? null
        : inquiryConsultationSchema.parse(row.consultation),
    history: [],
    historyNextCursor: null,
  };

  return { state, scopeFor };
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
  { state, scopeFor }: Awaited<ReturnType<typeof loadWorkflow>>,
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
        ? { ...check, currentScope: scopeFor(check.group, state.agreedScope) }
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
  const booking = await scopedInquiry(db, target).executeTakeFirst();

  if (!booking) return notFound;

  const loaded = await loadWorkflow(db, booking);

  return loadHistory(db, target, loaded, before);
}

function consultationScope(
  consultation: NonNullable<InquiryWorkflow["consultation"]>,
) {
  return [
    scopeDetail(
      "Type",
      consultation.kind === "call" ? "Video call" : "Site visit",
    ),
    scopeDetail("Date", consultation.date),
    scopeDetail("Time", `${consultation.time} ${consultation.timeZone}`),
    scopeDetail(
      consultation.kind === "call" ? "Meeting link" : "Venue address",
      consultation.location,
    ),
  ];
}

function detailText(details: WorkflowScopeDetail[]) {
  return details.map(({ label, value }) => `${label}: ${value}`).join("\n");
}

function applyAction(
  { state, scopeFor }: Awaited<ReturnType<typeof loadWorkflow>>,
  action: InquiryWorkflowAction,
  at: string,
): PrivateUpdate | ReturnType<typeof conflict> | null {
  switch (action.kind) {
    case "record_check": {
      const scope = scopeFor(action.group);
      state.checks = state.checks.map((check) =>
        check.group === action.group
          ? {
              group: action.group,
              status: action.status,
              note: action.note,
              scope,
              stale: false,
              checkedAt: at,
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
      const previous = state.agreedScope ?? {};
      const proposed = { ...previous, ...action.scope };

      if (
        Object.hasOwn(action.scope, "startTime") ||
        Object.hasOwn(action.scope, "endTime")
      ) {
        proposed.timeZone =
          proposed.startTime || proposed.endTime ? state.timeZone : null;
      }

      const changed = (
        Object.keys(proposed) as (keyof typeof proposed)[]
      ).filter((key) => previous[key] !== proposed[key]);

      if (!changed.length) return null;

      const scope = changed.map((key) =>
        scopeDetail(inquiryScopeLabels[key], proposed[key]),
      );

      state.agreedScope = proposed;
      state.checks = state.checks.map((check) => {
        const current = scopeFor(check.group, proposed);

        return check.status === "unchecked"
          ? { ...check, scope: current, stale: false }
          : {
              ...check,
              stale: check.stale || !isDeepStrictEqual(check.scope, current),
            };
      });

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
    case "schedule_consultation": {
      const scheduled = state.consultation?.status === "scheduled";
      const next = {
        kind: action.type,
        date: action.date,
        time: action.time,
        timeZone: state.timeZone,
        location: action.location,
        status: "scheduled" as const,
      };

      if (isDeepStrictEqual(state.consultation, next)) return null;

      state.consultation = next;
      const scope = consultationScope(next);
      const summary = scheduled
        ? "Consultation rescheduled"
        : "Consultation scheduled";

      return {
        summary,
        scope,
        milestone: {
          kind: scheduled
            ? "consultation_rescheduled"
            : "consultation_scheduled",
          body: `${summary}\n${detailText(scope)}`,
        },
      };
    }
    case "cancel_consultation": {
      if (state.consultation?.status !== "scheduled")
        return conflict("No consultation is scheduled");

      const scope = consultationScope(state.consultation);
      state.consultation = { ...state.consultation, status: "cancelled" };
      const summary = "Consultation cancelled";

      return {
        summary,
        scope,
        milestone: { kind: "consultation_cancelled", body: summary },
      };
    }
    case "record_consultation_outcome": {
      if (state.consultation?.status !== "scheduled")
        return conflict("No consultation is scheduled");

      state.consultation = { ...state.consultation, status: "completed" };
      const scope = [scopeDetail("Next action", action.nextAction)];

      state.followUp = {
        action: action.nextAction,
        dueOn: action.dueOn ?? null,
        timeZone: state.timeZone,
      };

      if (action.dueOn) {
        scope.push(
          scopeDetail("Due date", `${action.dueOn} (${state.timeZone})`),
        );
      }

      return {
        summary: "Consultation outcome recorded",
        note: action.decisions,
        scope,
      };
    }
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

  const workflowDetails = JSON.stringify({
    agreedScope: state.agreedScope ?? undefined,
    feasibilityChecks: state.checks.filter((check) => check.checkedAt),
    consultation: state.consultation ?? undefined,
  });

  await trx
    .insertInto("inquiry_workflows")
    .values({
      booking_request_id: target.bookingId,
      organizer_id: target.organizerId,
      ...details,
      details: workflowDetails,
    })
    .onConflict((oc) =>
      oc.column("booking_request_id").doUpdateSet({
        ...details,
        details: sql`inquiry_workflows.details || excluded.details`,
      }),
    )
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
      await touchBookingRevisionData(trx, target.bookingId);
      const revised = await trx
        .selectFrom("booking_requests")
        .select(bookingRevision.as("revision"))
        .where("id", "=", target.bookingId)
        .executeTakeFirstOrThrow();
      state.bookingRevision = revised.revision;
    }

    state.revision++;
    await persistWorkflow(trx, target, state);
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
