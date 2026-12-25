import { isDeepStrictEqual } from "node:util";
import {
  zonedFormat,
  zonedPartValues,
} from "@event-management/contracts/calendar-date";
import type { BookingEventDay } from "@event-management/contracts/booking-requests";
import {
  applicableInquiryDayChecks,
  inquiryDayCheckGroups,
  inquiryPlanningScope,
  type InquiryCheck,
  type InquiryCheckGroup,
} from "@event-management/contracts/inquiry-workflow";
import { requestedDayReadinessError } from "./requested-day-times.js";

export type WorkflowScopeDetail = {
  label: string;
  value: string;
  key?: string;
};

export const inquiryCheckLabels: Record<InquiryCheckGroup, string> = {
  date_and_crew: "Date and crew",
  venue_and_setup: "Venue and setup",
  services: "Services",
};

export const scopeDetail = (
  label: string,
  value?: string | number | null,
  key?: string,
): WorkflowScopeDetail => ({
  label,
  value: value == null ? "Not provided" : String(value),
  ...(key && { key }),
});

type ScopeContext = { days: BookingEventDay[]; timeZone: string };

function localClock(value: string | null, timeZone: string) {
  if (!value) return null;

  const parts = zonedPartValues(
    zonedFormat(timeZone, "minute"),
    new Date(value),
  );

  return `${parts.hour}:${parts.minute}`;
}

export function feasibilityScope(
  context: ScopeContext,
  group: InquiryCheckGroup,
  eventDayId: string,
): WorkflowScopeDetail[] {
  const day = context.days.find(({ id }) => id === eventDayId);

  if (!day) throw new Error("Check requires a day in this booking");

  const schedule = [
    scopeDetail("Date", day.date),
    scopeDetail(
      "Start",
      localClock(day.startsAt, context.timeZone),
      day.startsAt ?? undefined,
    ),
    scopeDetail(
      "End",
      localClock(day.endsAt, context.timeZone),
      day.endsAt ?? undefined,
    ),
    ...(day.endDate && day.endDate !== day.date
      ? [scopeDetail("End date", day.endDate)]
      : []),
    scopeDetail("Time zone", context.timeZone),
  ];

  if (group === "date_and_crew") return schedule;

  if (group === "venue_and_setup")
    return [
      ...schedule,
      scopeDetail("Venue", day.venueName, day.venueId ?? undefined),
      scopeDetail("Setup", day.setup),
      scopeDetail("Guests", day.guestCount),
    ];

  return [
    ...schedule,
    ...day.services.flatMap(
      ({ serviceId, name, requestedHours, requestedPax, notes }) => [
        scopeDetail(
          name,
          requestedHours == null
            ? "Hours not specified"
            : `${requestedHours} h`,
          serviceId,
        ),
        ...(requestedPax != null
          ? [scopeDetail(`${name} pax`, requestedPax)]
          : []),
        ...(notes ? [scopeDetail(`${name} notes`, notes)] : []),
      ],
    ),
  ];
}

export function visibleWorkflowChecks(
  context: ScopeContext,
  checks: InquiryCheck[],
) {
  return checks.flatMap((check) => {
    const day = context.days.find(({ id }) => id === check.eventDayId);

    if (
      !day ||
      !inquiryPlanningScope(day).available ||
      !applicableInquiryDayChecks(day).includes(check.group)
    )
      return [];

    const blockedReason = requestedDayReadinessError(
      day,
      context.timeZone,
      check.group,
    );

    return [{ ...check, ...(blockedReason && { blockedReason }) }];
  });
}

export function workflowChecks(
  context: ScopeContext,
  savedChecks: InquiryCheck[],
): InquiryCheck[] {
  return context.days.flatMap((day) =>
    inquiryDayCheckGroups.map((group) => {
      const scope = feasibilityScope(context, group, day.id);

      const saved = savedChecks.find(
        (entry) => entry.group === group && entry.eventDayId === day.id,
      );

      if (!saved)
        return {
          eventDayId: day.id,
          group,
          scope,
          status: "unchecked" as const,
          checkedBy: null,
          checkedAt: null,
          note: null,
          stale: false,
        };

      if (saved.status === "unchecked")
        return { ...saved, scope, stale: false };

      const stale = saved.stale || !isDeepStrictEqual(saved.scope, scope);

      return { ...saved, stale, ...(stale && { currentScope: scope }) };
    }),
  );
}
