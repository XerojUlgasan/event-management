import {
  zonedFormat,
  zonedPartValues,
} from "@event-management/contracts/calendar-date";
import type {
  InquiryAgreedScope,
  InquiryCheckGroup,
} from "@event-management/contracts/inquiry-workflow";
import type { bookingRequestDtos } from "./booking-request-response.js";

type Booking = Awaited<ReturnType<typeof bookingRequestDtos>>[number];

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
  const venue = [inquiryDetails?.venue?.name, booking.preferredVenueLocation]
    .filter(Boolean)
    .join(" · ");

  const services = booking.requestedServices.filter(
    (service) => !service.origin,
  );

  return {
    eventDate: day?.date ?? booking.preferredDate,
    startTime: localClock(day?.startsAt ?? booking.startsAt, timeZone),
    endTime: localClock(day?.endsAt ?? booking.endsAt, timeZone),
    timeZone,
    venue: venue || null,
    guestCount: booking.guestCount,
    packageName: inquiryDetails?.package?.name ?? booking.packageName,
    services:
      services
        .map((service) =>
          service.hours == null
            ? service.name
            : `${service.name} (${service.hours} h)`,
        )
        .join(", ") || null,
    budget: booking.budget,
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

export function feasibilityScope(
  booking: Booking,
  submitted: InquiryAgreedScope,
  agreed: InquiryAgreedScope | null,
  group: InquiryCheckGroup,
) {
  const scope = { ...submitted, ...agreed };

  const keys = (fields: (keyof InquiryAgreedScope)[]) =>
    fields.map((field) => scopeDetail(inquiryScopeLabels[field], scope[field]));

  if (group === "services_and_budget")
    return keys([
      "guestCount",
      "packageName",
      "services",
      "budget",
      "commitments",
    ]);

  const requestedDays = booking.requestedDays ?? [];

  const dates = requestedDays.map((day) => {
    const start = localClock(day.startsAt, booking.timeZone);
    const end = localClock(day.endsAt, booking.timeZone);

    return start && end && requestedDays.length > 1
      ? `${day.date} (${start}–${end})`
      : day.date;
  });

  const date =
    agreed && Object.hasOwn(agreed, "eventDate")
      ? scope.eventDate
      : dates.join(", ") ||
        scope.eventDate ||
        (booking.inquiryDetails?.dateFlexible ? "Flexible date" : null);
  const dateAndTime = [
    scopeDetail("Date", date),
    ...keys(["startTime", "endTime", "timeZone"]),
    ...(!agreed?.eventDate && booking.inquiryDetails?.datePreference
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
