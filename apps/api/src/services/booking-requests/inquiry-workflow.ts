import {
  venueFits,
  deriveDayEndsAt,
  packageEventMinutes,
  packageServiceTimeError,
} from "@event-management/contracts/booking-day-choices";
import { packageAddonChoicesSchema } from "@event-management/contracts/booking-draft";
import {
  packageAddonsSchema,
  packageServiceRequestProblems,
} from "@event-management/contracts/catalog-service-terms";
import { currentCatalog } from "../../data/catalog/catalog-version.js";
import { isDeepStrictEqual } from "node:util";
import { businessInformationSchema } from "@event-management/contracts/business-information";
import {
  inquiryWorkflowHistorySchema,
  saveInquiryWorkflowSchema,
  type InquiryWorkflow,
  type InquiryWorkflowAction,
  type SaveInquiryWorkflow,
  type UseLatestDaySelectionVersionInput,
} from "@event-management/contracts/inquiry-workflow";
import { sql, type Kysely, type Transaction } from "kysely";
import { activeOrganizerManager } from "../../data/auth/can-admin-access-organizer.js";
import { listBookingEventDaysData } from "../../data/booking-requests/list-booking-event-days.js";
import {
  applyInquiryDayAction,
  isInquiryDayAction,
} from "./inquiry-day-actions.js";
import { createAuditEventData } from "../../data/audit/create-audit-event.js";
import { loadPackageServices } from "../../data/packages/load-package-services.js";
import { packageServiceTerms } from "../packages/package-service-card.js";
import {
  bookingRevision,
  nextBookingRevision,
  touchBookingRevisionData,
} from "../../data/booking-requests/booking-revision.js";
import {
  listInquiryConsultations,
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
import { listDayDecisions } from "./inquiry-day-decisions.js";
import { venueSlotRulesEnabled } from "../../utils/venue-slot-rules.js";
import { releaseDaySlotsData } from "../../data/venue-reservations/release-venue-slots.js";
import {
  organizerSlotFailure,
  slotTransaction,
  syncDaySlot,
} from "../venue-reservations/booking-slots.js";
import { scopeDetail } from "./inquiry-workflow-scope.js";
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

  const [row, profile, consultations, daysByBooking] = await Promise.all([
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
    listInquiryConsultations(db, target),
    listBookingEventDaysData(db, [booking.id]),
  ]);
  const zone = businessInformationSchema.shape.hours.safeParse(
    (profile?.information as { hours?: unknown } | undefined)?.hours,
  );
  const days = daysByBooking.get(booking.id) ?? [];
  const state: InquiryWorkflow = {
    days,
    canManageDays: !storefrontOnly,
    revision: row?.revision ?? 0,
    bookingRevision: booking.revision,
    terminalState: workflowTerminalState(booking.status, row, days),
    closedAt: row?.closed_at?.toISOString() ?? null,
    bookingTimeZone: booking.time_zone,
    timeZone: (zone.success && zone.data.timeZone) || "Asia/Manila",
    dayDecisions: await listDayDecisions(
      db,
      booking.id,
      booking.time_zone,
      days,
    ),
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
      dayDecisions: [],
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
):
  | PrivateUpdate
  | ReturnType<typeof conflict>
  | { error: string; status: 404 }
  | null {
  switch (action.kind) {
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
  action: Extract<
    InquiryWorkflowAction,
    { kind: "move_day" | "cancel_day" | "save_day" }
  >,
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
  return slotTransaction(db, organizerSlotFailure, async (trx) => {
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

    if (dayAction) {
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

    if (dayAction && input.expectedBookingRevision !== booking.revision)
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
        : applyAction(target.bookingId, loaded, action, now.toISOString());

    if (!update) return loadHistory(trx, target, loaded);

    if ("error" in update) return update;

    // A closed inquiry can no longer be confirmed, so it stops holding venues.
    if (action.kind === "close")
      await releaseDaySlotsData(
        trx,
        state.days
          .filter(({ status }) => status === "requested")
          .map(({ id }) => id),
        "inquiry_closed",
      );

    if (update.milestone) {
      const thread = await trx
        .selectFrom("conversations")
        .select("id")
        .where("booking_request_id", "=", target.bookingId)
        .where("organizer_id", "=", target.organizerId)
        .where("customer_id", "=", booking.customer_id)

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

export function useLatestDaySelectionVersion(
  db: Kysely<DB>,
  target: InquiryTarget,
  actorId: string,
  input: UseLatestDaySelectionVersionInput,
) {
  return slotTransaction(db, organizerSlotFailure, async (trx) => {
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

    const day = state.days.find(({ id }) => id === input.eventDayId);

    if (!day) return { error: "Event day not found", status: 404 } as const;

    if (day.status !== "requested" || state.closedAt || state.terminalState)
      return conflict(
        "Only an open requested day can use a new catalog version",
      );

    const lockedDay = await trx
      .selectFrom("event_days")
      .select(
        sql<boolean>`updated_at = ${input.expectedDayUpdatedAt}::timestamptz`.as(
          "matches",
        ),
      )
      .where("id", "=", day.id)
      .where("booking_request_id", "=", booking.id)
      .forUpdate()
      .executeTakeFirst();

    if (!lockedDay?.matches)
      return conflict("The event day changed. Refresh and try again.");

    const now = sql<Date>`greatest(clock_timestamp(), updated_at + interval '1 millisecond')`;
    let previousVersionId: string;
    let versionId: string;

    if (input.kind === "package") {
      if (day.packageId !== input.itemId || !day.packageVersionId)
        return conflict("This package is no longer selected");

      const latest = await trx
        .selectFrom(currentCatalog("packages", "p"))
        .selectAll()
        .where("p.organizer_id", "=", target.organizerId)
        .where("p.id", "=", input.itemId)
        .forShare()
        .executeTakeFirst();

      if (
        !latest ||
        latest.archived_at ||
        (latest.package_type === "catalog" && !latest.published_at)
      )
        return conflict("The latest package version is unavailable");

      previousVersionId = day.packageVersionId;
      versionId = latest.version_id;

      if (versionId === previousVersionId)
        return loadHistory(trx, target, loaded);

      if (
        day.venueId &&
        !venueFits(day.venueMaxGuests, day.guestCount, latest.max_guests)
      )
        return conflict(
          "Choose a larger venue or No venue before updating the package.",
        );

      const includedVenue =
        day.venueId &&
        (await trx
          .selectFrom("package_version_venues")
          .select("venue_id")
          .where("package_version_id", "=", versionId)
          .where("venue_id", "=", day.venueId)
          .executeTakeFirst());

      if (day.venueId && !day.venueIsSeparate && !includedVenue)
        return conflict(
          "The venue is no longer included. Choose another venue or No venue first.",
        );

      const addons = packageAddonsSchema.parse(latest.addons);

      const addonIds = new Set(
        addons.filter(({ unit }) => unit !== "guest").map(({ id }) => id),
      );

      const selection = await trx
        .selectFrom("event_days_package")
        .select("addon_quantities")
        .where("event_day_id", "=", day.id)
        .executeTakeFirstOrThrow();

      const choices = packageAddonChoicesSchema
        .parse(selection.addon_quantities)
        .filter(({ addonId }) => addonIds.has(addonId));

      const eventMinutes = packageEventMinutes(
        { durationMinutes: latest.duration_minutes, addons },
        choices,
      );

      // Pricing drops extras the terms disallow, so refuse the update instead.
      const problems = (await loadPackageServices(trx, [versionId])).flatMap(
        (row) => {
          const request = day.services.find(
            ({ serviceId }) => serviceId === row.service_id,
          );

          if (
            request?.addonQuantities?.some(
              (item) =>
                !packageAddonsSchema
                  .parse(row.service_addons)
                  .some(
                    (addon) =>
                      addon.unit === "item" && addon.id === item.addonId,
                  ),
            )
          )
            return [
              `${row.name} has changed. Review its add-ons before updating.`,
            ];

          if (!request) return [];

          const timeError = packageServiceTimeError(
            eventMinutes,
            request.requestedHours,
          );
          const problems = timeError
            ? [timeError]
            : packageServiceRequestProblems(packageServiceTerms(row), request);

          return problems.map((problem) => `${row.name}: ${problem}`);
        },
      );

      if (problems.length) return conflict(problems.join(" "));

      const end = deriveDayEndsAt(day.startsAt, eventMinutes);

      if (includedVenue)
        await trx
          .updateTable("event_days_venue")
          .set({ excess_minutes: 0 })
          .where("event_day_id", "=", day.id)
          .execute();

      await trx
        .updateTable("event_days")
        .set({
          venue_kind: day.venueId
            ? includedVenue
              ? "included"
              : "separate"
            : "none",
          ...(end && { ends_at: new Date(end) }),
        })
        .where("id", "=", day.id)
        .execute();
      await trx
        .updateTable("event_days_package")
        .set({
          package_version_id: versionId,
          addon_quantities: JSON.stringify(choices),
          updated_at: now,
        })
        .where("event_day_id", "=", day.id)
        .execute();
    } else if (input.kind === "venue") {
      if (day.venueId !== input.itemId || !day.venueVersionId)
        return conflict("This venue is no longer selected");

      const latest = await trx
        .selectFrom(currentCatalog("venues", "v"))
        .selectAll()
        .where("v.organizer_id", "=", target.organizerId)
        .where("v.id", "=", input.itemId)
        .$if(venueSlotRulesEnabled(), (query) => query.forKeyShare())
        .$if(!venueSlotRulesEnabled(), (query) => query.forShare())
        .executeTakeFirst();

      if (!latest || latest.archived_at || !latest.published_at)
        return conflict("The latest venue version is unavailable");

      if (
        !venueFits(latest.max_guests, day.guestCount, day.packageMaxGuests ?? 0)
      )
        return conflict("The latest venue capacity is too small for this day.");

      previousVersionId = day.venueVersionId;
      versionId = latest.version_id;

      if (versionId === previousVersionId)
        return loadHistory(trx, target, loaded);

      const minutes = (day.venueIncludedMinutes ?? 0) + day.venueExcessMinutes;
      const excessMinutes = !day.venueIsSeparate
        ? 0
        : latest.included_minutes === day.venueIncludedMinutes
          ? day.venueExcessMinutes
          : latest.included_minutes === null
            ? 0
            : Math.max(0, minutes - latest.included_minutes);
      await trx
        .updateTable("event_days_venue")
        .set({
          venue_version_id: versionId,
          excess_minutes: excessMinutes,
          updated_at: now,
        })
        .where("event_day_id", "=", day.id)
        .execute();
    } else {
      const selected = day.services.find(
        ({ serviceId }) => serviceId === input.itemId,
      );

      if (!selected || selected.included)
        return conflict("Choose a separately selected service");

      const latest = await trx
        .selectFrom(currentCatalog("services", "s"))
        .selectAll()
        .where("s.organizer_id", "=", target.organizerId)
        .where("s.id", "=", input.itemId)
        .forShare()
        .executeTakeFirst();

      if (!latest || latest.archived_at || !latest.published_at)
        return conflict("The latest service version is unavailable");

      const available = packageAddonsSchema.parse(latest.addons);

      if (
        selected.addonQuantities?.some(
          (item) =>
            !available.some(
              (addon) => addon.unit === "item" && addon.id === item.addonId,
            ),
        )
      )
        return conflict("Review the selected service add-ons before updating.");

      previousVersionId = selected.serviceVersionId;
      versionId = latest.version_id;

      if (versionId === previousVersionId)
        return loadHistory(trx, target, loaded);

      await trx
        .updateTable("event_days_services")
        .set({ service_version_id: versionId, updated_at: now })
        .where("event_day_id", "=", day.id)
        .where("service_id", "=", input.itemId)
        .execute();
    }

    const draftSections = trx
      .selectFrom("event_days_quotations as section")
      .innerJoin(
        "booking_quotations as quote",
        "quote.id",
        "section.booking_quotation_id",
      )
      .select("section.id")
      .where("section.event_day_id", "=", day.id)
      .where("quote.status", "=", "draft");

    await trx
      .deleteFrom("event_days_quotations")
      .where("id", "in", draftSections)
      .execute();
    await trx
      .updateTable("event_days")
      .set({ updated_at: now })
      .where("id", "=", day.id)
      .execute();
    await touchBookingRevisionData(trx, booking.id);
    await syncDaySlot(trx, day.id);
    await createAuditEventData(trx, {
      organizer_id: target.organizerId,
      actor_id: actorId,
      action: "booking.day_selection_version_updated",
      entity_type: "booking_request",
      entity_id: booking.id,
      metadata: JSON.stringify({ ...input, previousVersionId, versionId }),
    });

    return loadInquiryWorkflow(trx, target);
  });
}
