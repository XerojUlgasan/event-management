import { isDeepStrictEqual } from "node:util";
import { createHash } from "node:crypto";
import type { ReviewedBookingService } from "@event-management/contracts/booking-draft";
import {
  zonedFormat,
  zonedPartValues,
} from "@event-management/contracts/calendar-date";
import {
  applicableInquiryDayChecks,
  inquiryDayCheckGroups,
  inquiryPlanningScope,
  type InquiryAgreedScope,
  type InquiryCheck,
  type InquiryCheckGroup,
  type InquirySubmittedScope,
} from "@event-management/contracts/inquiry-workflow";
import { requestedDayReadinessError } from "./requested-day-times.js";
import {
  quotedEventDay,
  type PlanningDay,
} from "../../data/booking-requests/list-booking-event-days.js";

type Booking = {
  requestedServices: ReviewedBookingService[];
  inquiryDetails: {
    venue: { name: string } | null;
    venuePreference: string | null;
    package: { name: string } | null;
    guestCount: number | null;
    budget: string | null;
  };
  timeZone: string;
  packageName: string | null;
};

export type WorkflowScopeDetail = {
  label: string;
  value: string;
  key?: string;
};

function localClock(value: string | null, timeZone: string) {
  if (!value) return null;

  const parts = zonedPartValues(
    zonedFormat(timeZone, "minute"),
    new Date(value),
  );

  return `${parts.hour}:${parts.minute}`;
}

export function submittedWorkflowScope(
  booking: Booking,
): InquirySubmittedScope {
  const { inquiryDetails, timeZone } = booking;
  const venue = [inquiryDetails.venue?.name, inquiryDetails.venuePreference]
    .filter(Boolean)
    .join(" · ");

  return {
    timeZone,
    venue: venue || null,
    guestCount: inquiryDetails.guestCount,
    packageName: inquiryDetails.package?.name ?? booking.packageName,
    services:
      booking.requestedServices
        .filter((service) => !service.origin)
        .map(({ name, hours }) =>
          hours === null ? name : `${name} (${hours} h)`,
        )
        .join(", ") || null,
    budget: inquiryDetails.budget,
  };
}

export function resolvedWorkflowScope(
  booking: Booking,
  agreed: InquiryAgreedScope,
  submitted = submittedWorkflowScope(booking),
): InquirySubmittedScope {
  return { ...submitted, ...agreed };
}

export const inquiryScopeLabels: Record<keyof InquiryAgreedScope, string> = {
  guestCount: "Guests",
  commitments: "Commitments",
  packageName: "Package",
  budget: "Budget",
};

export const inquiryCheckLabels: Record<InquiryCheckGroup, string> = {
  date_and_crew: "Date and crew",
  venue_and_setup: "Venue and setup",
  services: "Services",
  budget: "Budget",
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

type ScopeContext = {
  days: PlanningDay[];
  timeZone: string;
  resolvedDetails: InquirySubmittedScope;
  servicePreferences: ReviewedBookingService[];
  hasPackage?: boolean;
  hasVenuePreference?: boolean;
  budgetPackage?: { id: string; price: number };
  budgetQuote?: {
    id: string;
    version: number;
    currency: string;
    total_amount_minor: number;
  };
};

export function budgetRevision(context: ScopeContext) {
  return createHash("sha256")
    .update(JSON.stringify(feasibilityScope(context, "budget", null)))
    .digest("hex");
}

export function feasibilityScope(
  context: ScopeContext,
  group: InquiryCheckGroup,
  dayId: string | null,
): WorkflowScopeDetail[] {
  const {
    days,
    timeZone,
    resolvedDetails,
    servicePreferences,
    budgetPackage,
    budgetQuote,
  } = context;

  if (group === "budget") {
    const assigned = new Set(
      days
        .filter(
          (day) => day.status === "requested" || day.status === "scheduled",
        )
        .flatMap((day) => day.services.map(({ serviceId }) => serviceId)),
    );

    return [
      scopeDetail("Budget", resolvedDetails.budget),
      scopeDetail("Package", resolvedDetails.packageName),
      scopeDetail(
        "Package price",
        !budgetQuote && budgetPackage ? `₱${budgetPackage.price}` : null,
        budgetPackage?.id,
      ),
      ...(budgetQuote
        ? [
            scopeDetail(
              `Quote v${budgetQuote.version}`,
              `${budgetQuote.currency} ${(budgetQuote.total_amount_minor / 100).toFixed(2)}`,
              budgetQuote.id,
            ),
            scopeDetail(
              "Event plan",
              "Agreed scope",
              createHash("sha256")
                .update(
                  JSON.stringify({
                    days: days
                      .filter((day) => day.status === "requested")
                      .map(quotedEventDay),
                    timeZone,
                    guestCount: resolvedDetails.guestCount,
                    commitments: resolvedDetails.commitments,
                  }),
                )
                .digest("hex"),
            ),
          ]
        : []),
      ...servicePreferences.flatMap(({ offer, serviceId, name }) => {
        if (budgetQuote || !offer || !assigned.has(serviceId)) return [];

        const price = [
          offer.fixedPricePesos != null &&
            `₱${offer.fixedPricePesos} for ${offer.includedHours} h`,
          `₱${offer.hourlyRatePesos}/h`,
          offer.totalHours != null && `${offer.totalHours} h total`,
        ].filter(Boolean);

        return [
          scopeDetail(
            `${name} offer`,
            price.join(" · "),
            serviceId ?? undefined,
          ),
        ];
      }),
    ];
  }

  const day = days.find(({ id }) => id === dayId);

  if (!day) throw new Error("Check requires a day in this booking");

  const schedule = [
    scopeDetail("Date", day.date),
    scopeDetail(
      "Start",
      localClock(day.startsAt, timeZone),
      day.startsAt ?? undefined,
    ),
    scopeDetail(
      "End",
      localClock(day.endsAt, timeZone),
      day.endsAt ?? undefined,
    ),
    ...(day.endDate && day.endDate !== day.date
      ? [scopeDetail("End date", day.endDate)]
      : []),
    scopeDetail("Time zone", timeZone),
  ];

  if (group === "date_and_crew") return schedule;

  if (group === "venue_and_setup")
    return [
      ...schedule,
      scopeDetail("Venue", day.venueName, day.venueId ?? undefined),
      scopeDetail("Venue details", day.venueDetails),
      scopeDetail("Setup", day.setup),
      scopeDetail("Guests", resolvedDetails.guestCount),
    ];

  return [
    ...schedule,
    ...day.services.flatMap(({ serviceId, name, hours, notes }) => [
      scopeDetail(
        name,
        hours == null ? "Hours not specified" : `${hours} h`,
        serviceId ?? undefined,
      ),
      ...(notes ? [scopeDetail(`${name} notes`, notes)] : []),
    ]),
  ];
}

export function inquiryCheckAvailability(context: ScopeContext) {
  return inquiryPlanningScope(
    context.hasPackage ?? Boolean(context.budgetPackage),
    context.hasVenuePreference ?? false,
    context.servicePreferences,
    context.days.filter(
      (day) => day.status !== "moved" && day.status !== "cancelled",
    ),
  );
}

export function visibleWorkflowChecks(
  context: ScopeContext,
  checks: InquiryCheck[],
) {
  const availability = inquiryCheckAvailability(context);

  return checks.flatMap((check) => {
    if (check.group === "budget") return availability.available ? [check] : [];

    const day = context.days.find(({ id }) => id === check.dayId);

    if (
      !day ||
      !applicableInquiryDayChecks(availability, day).includes(check.group)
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
  const keys = [
    ...context.days.flatMap((day) =>
      inquiryDayCheckGroups.map((group) => ({ group, dayId: day.id })),
    ),
    { group: "budget" as const, dayId: null },
  ];

  return keys.map(({ group, dayId }) => {
    const scope = feasibilityScope(context, group, dayId);

    const saved = savedChecks.find(
      (entry) => entry.group === group && entry.dayId === dayId,
    );

    if (!saved)
      return {
        dayId,
        group,
        scope,
        status: "unchecked",
        checkedBy: null,
        checkedAt: null,
        note: null,
        stale: false,
      };

    if (saved.status === "unchecked") return { ...saved, scope, stale: false };

    const stale = saved.stale || !isDeepStrictEqual(saved.scope, scope);

    return { ...saved, stale, ...(stale && { currentScope: scope }) };
  });
}
