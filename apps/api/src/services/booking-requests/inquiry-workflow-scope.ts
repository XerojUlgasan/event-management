import { isDeepStrictEqual } from "node:util";
import type { ReviewedBookingService } from "@event-management/contracts/booking-draft";
import {
  calendarDateInTimeZone,
  zonedFormat,
  zonedPartValues,
} from "@event-management/contracts/calendar-date";
import {
  inquiryCheckGroupSchema,
  type InquiryAgreedScope,
  type InquiryCheck,
  type InquiryCheckGroup,
} from "@event-management/contracts/inquiry-workflow";

type Booking = {
  requestedDays:
    { date: string; startsAt: string | null; endsAt: string | null }[] | null;
  requestedServices: Pick<
    ReviewedBookingService,
    "name" | "hours" | "origin" | "notes" | "offer"
  >[];
  inquiryDetails: {
    venue: { name: string } | null;
    venuePreference: string | null;
    package: { name: string } | null;
    guestCount: number | null;
    budget: string | null;
    dateFlexible: boolean;
    datePreference: string | null;
  };
  timeZone: string;
  packageName: string | null;
};

export type WorkflowScopeDetail = { label: string; value: string };

function localClock(value: string | null, timeZone: string) {
  if (!value) return null;

  const parts = zonedPartValues(
    zonedFormat(timeZone, "minute"),
    new Date(value),
  );

  return `${parts.hour}:${parts.minute}`;
}

export function submittedWorkflowScope(booking: Booking): InquiryAgreedScope {
  const { inquiryDetails, requestedDays, timeZone } = booking;
  const day = requestedDays?.length === 1 ? requestedDays[0] : undefined;
  const venue = [inquiryDetails.venue?.name, inquiryDetails.venuePreference]
    .filter(Boolean)
    .join(" · ");

  const services = booking.requestedServices.filter(
    (service) => !service.origin,
  );

  return {
    eventDate: day?.date ?? null,
    startTime: localClock(day?.startsAt ?? null, timeZone),
    endTime: localClock(day?.endsAt ?? null, timeZone),
    timeZone,
    venue: venue || null,
    guestCount: inquiryDetails.guestCount,
    packageName: inquiryDetails.package?.name ?? booking.packageName,
    services:
      services
        .map((service) =>
          service.hours == null
            ? service.name
            : `${service.name} (${service.hours} h)`,
        )
        .join(", ") || null,
    budget: inquiryDetails.budget,
  };
}

export function resolvedWorkflowScope(
  booking: Booking,
  agreed: InquiryAgreedScope,
  submitted = submittedWorkflowScope(booking),
): InquiryAgreedScope {
  const selected =
    agreed.eventDate &&
    booking.requestedDays?.find((day) => day.date === agreed.eventDate);

  return {
    ...submitted,
    ...(selected && {
      startTime: localClock(selected.startsAt, booking.timeZone),
      endTime: localClock(selected.endsAt, booking.timeZone),
    }),
    ...agreed,
  };
}

export const inquiryScopeLabels: Record<keyof InquiryAgreedScope, string> = {
  eventDate: "Date",
  startTime: "Start time",
  endTime: "End time",
  timeZone: "Time zone",
  venue: "Venue",
  guestCount: "Guests",
  setupWindow: "Setup window",
  commitments: "Commitments",
  packageName: "Package",
  services: "Services",
  budget: "Budget",
};

export const inquiryCheckLabels: Record<InquiryCheckGroup, string> = {
  date_and_crew: "Date and crew",
  venue_and_setup: "Venue and setup",
  services_and_budget: "Services and budget",
};

export const scopeDetail = (
  label: string,
  value?: string | number | null,
): WorkflowScopeDetail => ({
  label,
  value: value == null ? "Not provided" : String(value),
});

function serviceDetails(booking: Booking) {
  return booking.requestedServices.flatMap(({ name, notes, offer }) => {
    const rows = notes ? [scopeDetail(`${name} notes`, notes)] : [];

    if (offer) {
      const price = [
        offer.fixedPricePesos != null &&
          `₱${offer.fixedPricePesos} for ${offer.includedHours} h`,
        `₱${offer.hourlyRatePesos}/h`,
        offer.totalHours != null && `${offer.totalHours} h total`,
      ].filter(Boolean);
      rows.push(scopeDetail(`${name} offer`, price.join(" · ")));
    }

    return rows;
  });
}

export function feasibilityScope(
  booking: Booking & { eventType: string },
  submitted: InquiryAgreedScope,
  agreed: InquiryAgreedScope,
  group: InquiryCheckGroup,
) {
  const scope = resolvedWorkflowScope(booking, agreed, submitted);

  const keys = (fields: (keyof InquiryAgreedScope)[]) =>
    fields.map((field) => scopeDetail(inquiryScopeLabels[field], scope[field]));

  if (group === "services_and_budget")
    return [
      ...keys([
        "guestCount",
        "packageName",
        "services",
        "budget",
        "commitments",
      ]),
      ...serviceDetails(booking),
    ];

  const requestedDays = booking.requestedDays ?? [];

  const dates =
    agreed.eventDate === undefined && requestedDays.length > 1
      ? requestedDays.map((day) => {
          const start =
            agreed.startTime === undefined
              ? localClock(day.startsAt, booking.timeZone)
              : agreed.startTime;
          const end =
            agreed.endTime === undefined
              ? localClock(day.endsAt, booking.timeZone)
              : agreed.endTime;

          return start || end
            ? `${day.date} (${start ?? "?"}–${end ?? "?"})`
            : day.date;
        })
      : [];

  const date =
    agreed.eventDate !== undefined
      ? agreed.eventDate
      : dates.join(", ") ||
        scope.eventDate ||
        (booking.inquiryDetails.dateFlexible ? "Flexible date" : null);

  // The same clock can mean two hours or 26 hours. Keep the day boundary
  // visible even if an agreement moves a single requested date.
  const overnight =
    agreed.endTime === null || agreed.eventDate === null
      ? []
      : requestedDays.flatMap((day) => {
          if (
            !day.endsAt ||
            (requestedDays.length > 1 &&
              agreed.eventDate &&
              agreed.eventDate !== day.date) ||
            calendarDateInTimeZone(new Date(day.endsAt), booking.timeZone) ===
              day.date
          )
            return [];

          return [agreed.eventDate ?? day.date];
        });

  const dateAndTime = [
    scopeDetail("Date", date),
    ...keys(["startTime", "endTime", "timeZone"]),
    ...(overnight.length
      ? [scopeDetail("Overnight start dates", overnight.join(", "))]
      : []),
    ...((agreed.eventDate === undefined ||
      (agreed.eventDate && agreed.eventDate === submitted.eventDate)) &&
    booking.inquiryDetails.datePreference
      ? [scopeDetail("Date preference", booking.inquiryDetails.datePreference)]
      : []),
  ];

  return group === "date_and_crew"
    ? [
        scopeDetail("Event type", booking.eventType),
        ...dateAndTime,
        ...keys(["commitments"]),
      ]
    : [...dateAndTime, ...keys(["venue", "guestCount", "setupWindow"])];
}

export function workflowChecks(
  booking: Booking & { eventType: string },
  submitted: InquiryAgreedScope,
  agreed: InquiryAgreedScope,
  savedChecks: InquiryCheck[],
): InquiryCheck[] {
  return inquiryCheckGroupSchema.options.map((group) => {
    const scope = feasibilityScope(booking, submitted, agreed, group);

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

    if (saved.status === "unchecked") return { ...saved, scope, stale: false };

    return {
      ...saved,
      stale: saved.stale || !isDeepStrictEqual(saved.scope, scope),
    };
  });
}
