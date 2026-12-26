import { isDeepStrictEqual } from "node:util";
import { businessInformationSchema } from "@event-management/contracts/business-information";
import {
  applicableInquiryDayChecks,
  inquiryPlanningScope,
  noInquiryPlanning,
  inquiryWorkflowHistorySchema,
  saveInquiryWorkflowSchema,
  type InquiryWorkflow,
  type InquiryWorkflowAction,
  type SaveInquiryWorkflow,
} from "@event-management/contracts/inquiry-workflow";
import { sql, type Kysely, type Transaction } from "kysely";
import { activeOrganizerManager } from "../../data/auth/can-admin-access-organizer.js";
import { listBookingEventDaysData } from "../../data/booking-requests/list-booking-event-days.js";
import {
  applyInquiryDayAction,
  isInquiryDayAction,
} from "./inquiry-day-actions.js";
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
import { hasBookingSubmissionSource } from "../../data/booking-requests/submission-source.js";
import { hidePrivateDayNotes } from "./booking-request-response.js";
import { selectSubmittedBookings } from "../../data/booking-requests/select-submitted-bookings.js";
import { selectInquiryWorkflow } from "../../data/inquiries/select-inquiry-workflow.js";
import { workflowTerminalState } from "../../data/inquiries/terminal-state.js";
import { createNotificationData } from "../../data/notifications/create-notification.js";
import { postInquiryMilestone } from "../../data/messages/post-inquiry-milestone.js";
import type { DB } from "../../db/types.js";
import { organizerAssistantPredicate } from "../../utils/ai-handoff.js";
import { requestedDayReadinessError } from "./requested-day-times.js";
import {
  feasibilityScope,
  inquiryCheckLabels,
  scopeDetail,
  visibleWorkflowChecks,
  workflowChecks,
} from "./inquiry-workflow-scope.js";
import {
  applyConsultation,
  conflict,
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
      qb.where(hasBookingSubmissionSource("booking_requests", "storefront")),
    );
}

type BookingRow = NonNullable<
  Awaited<ReturnType<typeof findBookingRequestData>>
>;

async function loadWorkflowForBooking(
  db: Kysely<DB>,
  booking: BookingRow,
  storefrontOnly = false,
) {
  const target = { organizerId: booking.organizer_id, bookingId: booking.id };

  if (!booking.time_zone)
    throw new Error("Submitted inquiry requires a time zone");

  const [row, profile, savedChecks, consultations, daysByBooking] =
    await Promise.all([
      selectInquiryWorkflow(db, booking.id)
        .select([
          "workflow.revision",
          "workflow.closed_at",
          "workflow.follow_up_action",
          "workflow.follow_up_time_zone",
          sql<string | null>`workflow.follow_up_due_on::text`.as("due_on"),
        ])
        .executeTakeFirst(),
      db
        .selectFrom("business_information")
        .select("information")
        .where("organizer_id", "=", booking.organizer_id)
        .where("id", "=", 1)
        .executeTakeFirst(),
      listInquiryChecks(db, target),
      listInquiryConsultations(db, target),
      listBookingEventDaysData(db, [booking.id]),
    ]);
  const zone = businessInformationSchema.shape.hours.safeParse(
    (profile?.information as { hours?: unknown } | undefined)?.hours,
  );
  const days = daysByBooking.get(booking.id) ?? [];
  const context = { days, timeZone: booking.time_zone };
  const state: InquiryWorkflow = {
    days,
    canManageDays: !storefrontOnly,
    revision: row?.revision ?? 0,
    bookingRevision: booking.revision,
    terminalState: workflowTerminalState(booking.status, row, days),
    closedAt: row?.closed_at?.toISOString() ?? null,
    bookingTimeZone: booking.time_zone,
    timeZone: (zone.success && zone.data.timeZone) || "Asia/Manila",
    checks: workflowChecks(context, savedChecks),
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

  return { state };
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

  const { state } = await loadWorkflowForBooking(trx, booking);
  await markStaleInquiryChecks(trx, target, state.checks);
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
  { state }: Awaited<ReturnType<typeof loadWorkflowForBooking>>,
  before?: number,
) {
  if (!state.canManageDays) {
    return {
      ...state,
      days: state.days.map(hidePrivateDayNotes),
      checks: [],
      followUp: null,
      consultations: state.consultations.map((entry) => ({
        ...entry,
        decisions: null,
      })),
      history: [],
      historyNextCursor: null,
    };
  }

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
    checks: visibleWorkflowChecks(
      { ...state, timeZone: state.bookingTimeZone },
      state.checks,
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

// Caller owns the booking and day locks when using this during confirmation.
export async function loadInquiryWorkflow(
  trx: Transaction<DB>,
  target: InquiryTarget,
) {
  const booking = await scopedInquiry(trx, target).executeTakeFirst();

  if (!booking) return notFound;

  const loaded = await loadWorkflowForBooking(
    trx,
    booking,
    target.storefrontOnly,
  );

  return loadHistory(trx, target, loaded);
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

      const loaded = await loadWorkflowForBooking(
        trx,
        booking,
        target.storefrontOnly,
      );

      return loadHistory(trx, target, loaded, before);
    });
}

function applyAction(
  bookingId: string,
  { state }: Awaited<ReturnType<typeof loadWorkflowForBooking>>,
  action: Exclude<
    InquiryWorkflowAction,
    Parameters<typeof applyInquiryDayAction>[4]
  >,
  at: string,
  actorId: string,
):
  | PrivateUpdate
  | ReturnType<typeof conflict>
  | { error: string; status: 404 }
  | null {
  switch (action.kind) {
    case "record_check": {
      const day = state.days.find(({ id }) => id === action.eventDayId);

      if (!day) return { error: "Event day not found", status: 404 } as const;

      if (day.status !== "requested")
        return conflict("Only requested days can be checked");

      if (!inquiryPlanningScope(day).available)
        return conflict(noInquiryPlanning);

      if (!applicableInquiryDayChecks(day).includes(action.group))
        return conflict("This check does not apply to the event day.");

      const error = requestedDayReadinessError(
        day,
        state.bookingTimeZone,
        action.group,
      );

      if (error) return conflict(error);

      const scope = feasibilityScope(
        { ...state, timeZone: state.bookingTimeZone },
        action.group,
        action.eventDayId,
      );
      state.checks = state.checks.map((check) =>
        check.group === action.group && check.eventDayId === action.eventDayId
          ? {
              eventDayId: action.eventDayId,
              group: action.group,
              status: action.status,
              note: action.note,
              scope,
              stale: false,
              checkedBy: action.status === "unchecked" ? null : actorId,
              checkedAt: action.status === "unchecked" ? null : at,
            }
          : check,
      );

      return {
        summary: [
          day?.date,
          inquiryCheckLabels[action.group],
          checkStatus[action.status],
        ]
          .filter(Boolean)
          .join(" · "),
        note: action.note,
        scope,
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
      return applyConsultation(bookingId, state, action);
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

async function recordWorkflowHistory(
  trx: Transaction<DB>,
  target: InquiryTarget,
  actorId: string,
  input: SaveInquiryWorkflow,
  state: InquiryWorkflow,
  update: PrivateUpdate,
  now: Date,
) {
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
}

async function notifyCustomer(
  trx: Transaction<DB>,
  booking: { customer_id: string | null; organizer_id: string },
  { notification }: PrivateUpdate,
) {
  if (!notification || !booking.customer_id) return;

  await createNotificationData(
    trx,
    { userId: booking.customer_id, organizerId: booking.organizer_id },
    notification.sourceEventId,
    notification.content,
  );
}

// The decision transaction already owns the booking lock. Record the same
// history as Planning even for older bookings without a conversation.
export async function recordApprovedChange(
  trx: Transaction<DB>,
  bookingId: string,
  actorId: string,
  requestId: string,
  action: Extract<InquiryWorkflowAction, { kind: "move_day" | "cancel_day" }>,
  update: PrivateUpdate,
) {
  const booking = await findBookingRequestData(trx, bookingId);

  if (!booking) throw new Error("Approved booking disappeared");

  const target = {
    bookingId,
    organizerId: booking.organizer_id,
    storefrontOnly: false,
  };
  const { state } = await loadWorkflowForBooking(trx, booking);
  const input = { requestId, expectedRevision: state.revision, action };
  state.revision++;
  await persistWorkflow(trx, target, state);
  await markStaleInquiryChecks(trx, target, state.checks);
  await recordWorkflowHistory(
    trx,
    target,
    actorId,
    input,
    state,
    update,
    new Date(),
  );

  if (update.milestone) {
    const thread = await trx
      .selectFrom("conversations")
      .select("id")
      .where("booking_request_id", "=", bookingId)
      .where("organizer_id", "=", booking.organizer_id)
      .where("customer_id", "=", booking.customer_id)
      .where((eb) => eb.not(organizerAssistantPredicate("ai_handoff")))
      .forUpdate()
      .executeTakeFirst();

    if (thread)
      await postInquiryMilestone(trx, {
        ...target,
        actorId,
        ...update.milestone,
      });
  }

  await notifyCustomer(trx, booking, update);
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

    const loaded = await loadWorkflowForBooking(
      trx,
      booking,
      target.storefrontOnly,
    );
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

    const action = input.action;
    const dayAction = isInquiryDayAction(action);

    if (dayAction || action.kind === "record_check") {
      const membership = await trx
        .selectFrom("organizer_memberships")
        .select("role")
        .where("organizer_id", "=", target.organizerId)
        .where("user_id", "=", actorId)
        .where(activeOrganizerManager("organizer_memberships"))
        .forShare()
        .executeTakeFirst();

      if (target.storefrontOnly || !membership)
        return {
          error: "Organizer management access required",
          status: 403,
        } as const;
    }

    if (state.terminalState && state.terminalState !== "confirmed")
      return conflict("This inquiry is no longer open");

    if (state.revision !== input.expectedRevision)
      return conflict(
        "This inquiry changed. Reload its workflow and try again.",
      );

    if (
      (dayAction || action.kind === "record_check") &&
      input.expectedBookingRevision !== booking.revision
    )
      return conflict(
        "The event brief changed. Reload the workflow before saving.",
      );

    if (
      action.kind === "cancel_booking" ||
      action.kind === "move_day" ||
      action.kind === "cancel_day" ||
      action.kind === "postpone_day"
    ) {
      const pending = trx
        .selectFrom("event_day_change_requests")
        .select("id")
        .where("booking_request_id", "=", booking.id)
        .where("status", "=", "pending");

      const affected =
        action.kind === "cancel_booking"
          ? pending
          : pending.where("event_day_id", "=", action.eventDayId);

      if (await affected.executeTakeFirst())
        return conflict(
          "Review the pending request in Change requests before changing this schedule.",
        );
    }

    if (action.kind === "record_check") {
      const day = await trx
        .selectFrom("event_days")
        .select("id")
        .where("booking_request_id", "=", booking.id)
        .where("id", "=", action.eventDayId)
        .forUpdate()
        .executeTakeFirst();

      if (!day) return { error: "Event day not found", status: 404 } as const;
    }

    const { now } = await sql<{ now: Date }>`select clock_timestamp() as now`
      .execute(trx)
      .then((result) => result.rows[0]!);

    const update:
      PrivateUpdate | { error: string; status: 400 | 404 | 409 } | null =
      dayAction
        ? await applyInquiryDayAction(
            trx,
            booking,
            state,
            actorId,
            action,
            now.toISOString(),
          )
        : applyAction(
            target.bookingId,
            loaded,
            action,
            now.toISOString(),
            actorId,
          );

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

      if (!thread) {
        if (dayAction)
          throw new Error("Event day change requires a customer thread");

        return conflict("This inquiry has no customer thread");
      }

      await postInquiryMilestone(trx, {
        ...target,
        actorId,
        ...update.milestone,
      });
    }

    if (dayAction || action.kind === "close") {
      const revised = await trx
        .updateTable("booking_requests")
        .set({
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
      const { group, eventDayId } = input.action;

      const check = state.checks.find(
        (item) => item.group === group && item.eventDayId === eventDayId,
      )!;

      await recordInquiryCheck(trx, target, check, actorId);
    }

    if (dayAction) await refreshInquiryCheckStaleness(trx, booking.id);
    else await markStaleInquiryChecks(trx, target, state.checks);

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

    await recordWorkflowHistory(
      trx,
      target,
      actorId,
      input,
      state,
      update,
      now,
    );
    await notifyCustomer(trx, booking, update);

    if (!dayAction) return loadHistory(trx, target, loaded);

    const updated = await scopedInquiry(trx, target).executeTakeFirstOrThrow();

    return loadHistory(
      trx,
      target,
      await loadWorkflowForBooking(trx, updated, target.storefrontOnly),
    );
  });
}
