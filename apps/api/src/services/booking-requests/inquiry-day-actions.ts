import {
  applicableInquiryDayChecks,
  inquiryPlanningScope,
  type EventDayPlan,
  type InquiryWorkflow,
  type InquiryWorkflowAction,
} from "@event-management/contracts/inquiry-workflow";
import { servicePricingSchema } from "@event-management/contracts/catalog-service-terms";
import {
  sql,
  type Transaction,
  type Selectable,
  type Insertable,
} from "kysely";
import type { BookingRequests, DB, EventServices } from "../../db/types.js";
import {
  recordDayServiceEdits,
  removeDayServiceEdits,
} from "../../data/booking-requests/package-day-services.js";
import { listBookingEventDaysData } from "../../data/booking-requests/list-booking-event-days.js";
import { addStatusHistoryData } from "../../data/booking-requests/add-status-history.js";
import { recordInquiryCheck } from "../../data/booking-requests/inquiry-workflow-records.js";
import { endEventDayData } from "../../data/event-days/end-event-day.js";
import { createNotificationData } from "../../data/notifications/create-notification.js";
import {
  requestedDayReadinessError,
  requestedDayTimesError,
} from "./requested-day-times.js";
import { feasibilityScope, scopeDetail } from "./inquiry-workflow-scope.js";

type Booking = Selectable<BookingRequests>;

function dayError<S extends 400 | 404 | 409>(error: string, status: S) {
  return { error, status };
}

type DayAction = Extract<
  InquiryWorkflowAction,
  {
    kind:
      | "save_day"
      | "remove_day"
      | "move_day"
      | "postpone_day"
      | "cancel_day"
      | "cancel_booking"
      | "set_date_options";
  }
>;

export function isInquiryDayAction(
  action: InquiryWorkflowAction,
): action is DayAction {
  return (
    action.kind === "save_day" ||
    action.kind === "remove_day" ||
    action.kind === "move_day" ||
    action.kind === "postpone_day" ||
    action.kind === "cancel_day" ||
    action.kind === "cancel_booking" ||
    action.kind === "set_date_options"
  );
}

type Day = InquiryWorkflow["days"][number];

async function prepareDayPlan(
  trx: Transaction<DB>,
  booking: Booking,
  state: InquiryWorkflow,
  day: EventDayPlan,
  previous: Day | undefined,
  moving: boolean,
) {
  const invalid = requestedDayTimesError(
    day.date,
    day.startsAt,
    day.endsAt,
    state.bookingTimeZone,
  );

  if (invalid) return dayError(invalid, 400);

  if (moving && (!day.startsAt || !day.endsAt))
    return dayError("Enter the replacement date, start and end times", 400);

  if (
    !moving &&
    state.days.some((row) => row.date === day.date && row.id !== previous?.id)
  )
    return dayError("This date is already in the plan", 409);

  let venueName = day.venueName;
  let venueDetails = day.venueDetails;

  if (day.venueId) {
    if (day.venueId === previous?.venueId) {
      venueName = previous.venueName;
    } else {
      const venue = await trx
        .selectFrom("venues")
        .select(["name", "location"])
        .where("organizer_id", "=", booking.organizer_id)
        .where("id", "=", day.venueId)
        .where("archived_at", "is", null)
        .forShare()
        .executeTakeFirst();

      if (!venue) return dayError("Choose a venue from this organizer", 404);

      venueName = venue.name;
      venueDetails ??= venue.location;
    }
  }

  const services =
    day.services ??
    (previous?.services ?? state.packageServices).map(
      ({ id, serviceId, name, hours, notes }) => ({
        id,
        serviceId,
        name,
        hours,
        notes,
      }),
    );

  const catalogIds = services.flatMap(({ serviceId }) =>
    serviceId ? [serviceId] : [],
  );

  const catalog = catalogIds.length
    ? await trx
        .selectFrom("services")
        .select([
          "id",
          "name",
          "hourly_rate_pesos",
          "fixed_price_pesos",
          "included_hours",
        ])
        .where("organizer_id", "=", booking.organizer_id)
        .where("id", "in", catalogIds)
        .where("archived_at", "is", null)
        .forShare()
        .execute()
    : [];

  const catalogById = new Map(catalog.map((service) => [service.id, service]));

  const assignments: Omit<Insertable<EventServices>, "event_day_id">[] = [];
  const retainedIds = new Set<string>();

  for (const assignment of services) {
    const existing = assignment.id
      ? previous?.services.find(({ id }) => id === assignment.id)
      : undefined;

    const preferenceId =
      "preferenceId" in assignment ? assignment.preferenceId : undefined;

    const preference = preferenceId
      ? state.servicePreferences.find(({ id }) => id === preferenceId)
      : undefined;

    if ((assignment.id && !existing) || (preferenceId && !preference))
      return dayError("Service assignment or preference not found", 404);

    if (assignment.id && retainedIds.has(assignment.id))
      return dayError("Choose each service assignment once", 400);

    if (assignment.id) retainedIds.add(assignment.id);

    const original = existing ?? preference;

    if (original && original.serviceId !== assignment.serviceId)
      return dayError(
        "Remove the assignment before changing its catalog service",
        400,
      );

    const service = assignment.serviceId
      ? catalogById.get(assignment.serviceId)
      : undefined;

    if (assignment.serviceId && !service && !existing)
      return dayError("Choose services from this organizer", 404);

    const pricing = servicePricingSchema.safeParse({
      hourlyRatePesos: service?.hourly_rate_pesos,
      fixedPricePesos: service?.fixed_price_pesos,
      includedHours: service?.included_hours,
    });
    const terms =
      original?.catalogPricing ?? (pricing.success ? pricing.data : null);
    assignments.push({
      ...(existing && !moving && { id: existing.id }),
      organizer_id: booking.organizer_id,
      booking_request_id: booking.id,
      service_id: assignment.serviceId,
      service_name: assignment.serviceId
        ? (original?.name ?? service!.name)
        : assignment.name,
      requested_hours: assignment.hours,
      notes: assignment.notes,
      added_by: original && !original.origin ? "customer" : "organizer",
      pricing: terms ? JSON.stringify(terms) : null,
      updated_at: new Date(),
    });
  }

  return {
    assignments,
    dayValues: {
      day: day.date,
      starts_at: day.startsAt,
      ends_at: day.endsAt,
      venue_id: day.venueId,
      venue_organizer_id: day.venueId ? booking.organizer_id : null,
      venue_name: venueName,
      venue_details: venueDetails,
      setup: day.setup,
      updated_at: sql<Date>`clock_timestamp()`,
    },
  };
}

async function savePlan(
  trx: Transaction<DB>,
  booking: Booking,
  state: InquiryWorkflow,
  day: EventDayPlan,
  previous: Day | undefined,
  checks?: Extract<DayAction, { kind: "move_day" }>["checks"],
) {
  const moving = checks !== undefined;
  const plan = await prepareDayPlan(trx, booking, state, day, previous, moving);

  if ("error" in plan) return plan;

  const replacement = {
    ...day,
    venueName: plan.dayValues.venue_name,
    venueDetails: plan.dayValues.venue_details,
    services: plan.assignments.map(({ service_id, service_name }) => ({
      serviceId: service_id ?? null,
      name: service_name,
    })),
  };

  const scope = inquiryPlanningScope(
    state.hasPackage,
    state.hasVenuePreference,
    state.servicePreferences,
    [
      ...state.days.filter(
        ({ id, status }) =>
          id !== previous?.id && status !== "moved" && status !== "cancelled",
      ),
      replacement,
    ],
  );

  const groups = applicableInquiryDayChecks(scope, replacement);

  if (checks) {
    if (
      !scope.available ||
      groups.length !== Object.keys(checks).length ||
      groups.some((group) => !checks[group])
    )
      return dayError(
        "Confirm exactly the checks that apply to the replacement day",
        409,
      );

    for (const group of groups) {
      const error = requestedDayReadinessError(
        replacement,
        state.bookingTimeZone,
        group,
      );

      if (error) return dayError(error, 409);
    }
  }

  const row =
    previous && !moving
      ? await trx
          .updateTable("event_days")
          .set(plan.dayValues)
          .where("booking_request_id", "=", booking.id)
          .where("id", "=", previous.id)
          .where("status", "=", "requested")
          .returning("id")
          .executeTakeFirstOrThrow()
      : await trx
          .insertInto("event_days")
          .values({
            ...plan.dayValues,
            booking_request_id: booking.id,
            status: moving ? "scheduled" : "requested",
          })
          .returning("id")
          .executeTakeFirstOrThrow();

  const retained = plan.assignments.flatMap(({ id }) =>
    typeof id === "string" ? [id] : [],
  );

  await trx
    .deleteFrom("event_services")
    .where("booking_request_id", "=", booking.id)
    .where("event_day_id", "=", row.id)
    .$if(retained.length > 0, (qb) => qb.where("id", "not in", retained))
    .execute();

  if (plan.assignments.length)
    await trx
      .insertInto("event_services")
      .values(
        plan.assignments.map((assignment) => ({
          ...assignment,
          event_day_id: row.id,
        })),
      )
      .onConflict((oc) =>
        oc.column("id").doUpdateSet((eb) => ({
          service_name: eb.ref("excluded.service_name"),
          requested_hours: eb.ref("excluded.requested_hours"),
          notes: eb.ref("excluded.notes"),
          updated_at: eb.ref("excluded.updated_at"),
        })),
      )
      .execute();

  if (!moving)
    await recordDayServiceEdits(trx, booking, row.id, state.hasPackage);

  return { id: row.id, groups };
}

export async function applyInquiryDayAction(
  trx: Transaction<DB>,
  booking: Booking,
  state: InquiryWorkflow,
  actorId: string,
  action: DayAction,
  at: string,
) {
  const previous =
    "dayId" in action && action.dayId
      ? state.days.find(({ id }) => id === action.dayId)
      : undefined;

  if ("dayId" in action && action.dayId && !previous)
    return dayError("Event day not found", 404);

  switch (action.kind) {
    case "save_day": {
      if (previous && previous.status !== "requested")
        return dayError("Only requested days can be edited", 409);

      if (!previous && state.days.length >= 366)
        return dayError("The booking has reached the event day limit", 400);

      const result = await savePlan(trx, booking, state, action.day, previous);

      if ("error" in result) return result;

      return {
        summary: previous ? "Event day updated" : "Event day added",
        scope: [scopeDetail("Date", action.day.date)],
      };
    }
    case "remove_day":
      if (previous?.status !== "requested")
        return dayError("Only requested days can be removed", 409);

      await trx
        .deleteFrom("event_days")
        .where("booking_request_id", "=", booking.id)
        .where("id", "=", previous.id)
        .execute();
      await removeDayServiceEdits(trx, booking.id, previous.id);

      return {
        summary: "Event day removed",
        scope: [scopeDetail("Date", previous.date)],
      };
    case "set_date_options":
      await trx
        .updateTable("booking_requests")
        .set({ dates_are_alternatives: action.datesAreAlternatives })
        .where("id", "=", booking.id)
        .execute();

      return {
        summary: action.datesAreAlternatives
          ? "Dates marked as alternatives"
          : "Dates marked as agreed together",
      };
    case "move_day": {
      if (previous?.status !== "scheduled" && previous?.status !== "postponed")
        return dayError("Only scheduled or postponed days can be moved", 409);

      const result = await savePlan(
        trx,
        booking,
        state,
        action.day,
        previous,
        action.checks,
      );

      if ("error" in result) return result;

      const days = (await listBookingEventDaysData(trx, [booking.id])).get(
        booking.id,
      )!;
      const target = {
        bookingId: booking.id,
        organizerId: booking.organizer_id,
      };

      for (const group of result.groups) {
        await recordInquiryCheck(
          trx,
          target,
          {
            group,
            dayId: result.id,
            status: action.checks[group]!.status,
            stale: false,
            note: action.checks[group]!.note,
            checkedAt: at,
            checkedBy: actorId,
            scope: feasibilityScope(
              { ...state, days, timeZone: state.bookingTimeZone },
              group,
              result.id,
            ),
          },
          actorId,
        );
      }

      await endEventDayData(trx, previous.id, "moved", result.id);

      return {
        summary: "Event day moved",
        scope: [
          scopeDetail("Previous date", previous.date),
          scopeDetail("Replacement date", action.day.date),
        ],
        milestone: {
          kind: "event_day_moved",
          body: `Event day moved from ${previous.date} to ${action.day.date}. See the updated schedule in your booking details.`,
        },
      };
    }
    case "postpone_day":
    case "cancel_day": {
      const status = action.kind === "postpone_day" ? "postponed" : "cancelled";

      if (
        previous?.status !== "scheduled" &&
        !(status === "cancelled" && previous?.status === "postponed")
      )
        return dayError("This event day cannot be changed", 409);

      await endEventDayData(trx, previous!.id, status, null);

      return {
        summary: `Event day ${status}`,
        scope: [scopeDetail("Date", previous!.date)],
        milestone: {
          kind: `event_day_${status}`,
          body: `Event day on ${previous!.date} was ${status}. See your booking details for the current schedule.`,
        },
      };
    }
    case "cancel_booking": {
      await trx
        .updateTable("event_days")
        .set({ status: "cancelled", updated_at: sql<Date>`clock_timestamp()` })
        .where("booking_request_id", "=", booking.id)
        .where("status", "in", ["scheduled", "postponed"])
        .execute();
      await trx
        .updateTable("booking_requests")
        .set({ status: "cancelled" })
        .where("id", "=", booking.id)
        .execute();
      const event = await addStatusHistoryData(
        trx,
        booking.id,
        "cancelled",
        actorId,
        action.reason,
      );
      await createNotificationData(
        trx,
        { userId: booking.customer_id!, organizerId: booking.organizer_id },
        event.id,
        {
          type: "booking_status_updated",
          payload: {
            bookingRequestId: booking.id,
            bookingReference: booking.reference,
            status: "cancelled",
          },
        },
      );

      return {
        summary: "Booking cancelled",
        milestone: {
          kind: "booking_cancelled",
          body: `Booking cancelled\n${action.reason}`,
        },
      };
    }
  }
}
