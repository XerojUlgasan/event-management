import { listRequestedDaySchedulesData } from "./list-requested-day-schedules.js";
import { listEventServicesData } from "./list-event-services.js";
import {
  resolvedWorkflowScope,
  submittedWorkflowScope,
} from "../../services/booking-requests/inquiry-workflow-scope.js";
import { createHash } from "node:crypto";
import {
  calendarDateInTimeZone,
  zonedFormat,
  zonedPartValues,
} from "@event-management/contracts/calendar-date";
import {
  inquiryAgreedScopeSchema,
  type InquiryAgreedScope,
} from "@event-management/contracts/inquiry-workflow";
import { storedSectionsSchema } from "@event-management/contracts/catalog-canvas";
import type { EventScope } from "@event-management/contracts/inquiry-confirmation";
import { inquiryDetailsSchema } from "@event-management/contracts/organizer-inquiry";
import type { Selectable, Transaction } from "kysely";
import type { BookingRequests, DB, Packages } from "../../db/types.js";
import { canvasServiceIds } from "../../utils/catalog-canvas.js";

type BookingSchedule = {
  timeZone: string;
  requestedDays: {
    date: string;
    startsAt: string | null;
    endsAt: string | null;
  }[];
};

// Keep the clock when a single-day event moves, without attaching the old
// date's instant to the new date.
function rescheduledClock(value: string | null, zone: string | null) {
  if (!value) return null;

  const { hour, minute } = zonedPartValues(
    zonedFormat(zone ?? "UTC", "minute"),
    new Date(value),
  );

  return `${hour}:${minute}`;
}

function movedEndDate(
  originalDate: string,
  end: string | null,
  date: string,
  zone: string | null,
) {
  if (!end) return undefined;

  const originalEndDate = calendarDateInTimeZone(new Date(end), zone ?? "UTC");

  if (originalDate === originalEndDate) return undefined;

  const dayOffset = Date.parse(originalEndDate) - Date.parse(originalDate);

  return new Date(Date.parse(date) + dayOffset).toISOString().slice(0, 10);
}

export function quotationSchedule(
  booking: BookingSchedule,
  agreed: InquiryAgreedScope | null,
) {
  const saved = booking.requestedDays;
  const single = saved.length === 1 ? saved[0] : undefined;
  const timeZone =
    agreed?.timeZone === undefined ? booking.timeZone : agreed.timeZone;

  // A zone override changes the zone, not the customer's wall-clock fields.
  // An unchanged zone keeps the exact instant and its original day boundary.
  const clock = (instant: string | null) =>
    timeZone === booking.timeZone
      ? instant
      : rescheduledClock(instant, booking.timeZone);

  const eventTimes = {
    startTime: clock(single?.startsAt ?? null),
    endTime: clock(single?.endsAt ?? null),
  };

  const days = saved.map((day) => ({
    date: day.date,
    startTime: clock(day.startsAt),
    endTime: clock(day.endsAt),
    ...(timeZone !== booking.timeZone && {
      endDate: movedEndDate(day.date, day.endsAt, day.date, booking.timeZone),
    }),
  }));

  let selectedDays: NonNullable<EventScope["dayTimes"]> = days;

  if (agreed?.eventDate !== undefined) {
    const date = agreed.eventDate;

    const matchingDay = days.find((day) => day.date === date);

    selectedDays = date
      ? [
          matchingDay ?? {
            date,
            startTime: rescheduledClock(
              single?.startsAt ?? null,
              booking.timeZone,
            ),
            endTime: rescheduledClock(single?.endsAt ?? null, booking.timeZone),
            ...(single && {
              endDate: movedEndDate(
                single.date,
                single.endsAt,
                date,
                booking.timeZone,
              ),
            }),
          },
        ]
      : [];
  }

  // An explicit null clears that time. An omitted field keeps its saved value.
  const overrides = {
    ...(agreed?.startTime !== undefined && { startTime: agreed.startTime }),
    ...(agreed?.endTime !== undefined && { endTime: agreed.endTime }),
  };
  const summary = selectedDays.length === 1 ? selectedDays[0]! : eventTimes;

  return {
    dates: selectedDays.map((day) => day.date),
    dayTimes: selectedDays.map((day) => {
      const endDate =
        agreed?.endTime === null
          ? undefined
          : (day.endDate ??
            (agreed?.endTime && day.endTime?.includes("T")
              ? movedEndDate(day.date, day.endTime, day.date, timeZone)
              : undefined));

      return {
        date: day.date,
        startTime: day.startTime,
        endTime: day.endTime,
        ...overrides,
        ...(endDate && { endDate }),
      };
    }),
    startTime: summary.startTime,
    endTime: summary.endTime,
    ...overrides,
    timeZone,
  };
}

export async function quotationEventScope(
  db: Transaction<DB>,
  booking: Selectable<BookingRequests>,
  pkg: Selectable<Packages>,
  terms: string | null,
): Promise<EventScope> {
  if (!booking.time_zone || !booking.event_type)
    throw new Error("Expected a submitted booking");

  const inquiryDetails = inquiryDetailsSchema.parse(booking.inquiry_details);
  const agreed = inquiryAgreedScopeSchema.parse(booking.agreed_details);
  const requestedDays =
    (await listRequestedDaySchedulesData(db, [booking.id])).get(booking.id) ??
    [];
  const requestedServices =
    (await listEventServicesData(db, [booking.id])).get(booking.id) ?? [];
  const schedule = { requestedDays, timeZone: booking.time_zone };
  const source = {
    ...schedule,
    requestedServices,
    inquiryDetails,
    packageName: pkg.name,
  };
  const submitted = submittedWorkflowScope(source);
  const resolved = resolvedWorkflowScope(source, agreed, submitted);
  const ids = [...canvasServiceIds(storedSectionsSchema.parse(pkg.canvas))];
  const included = ids.length
    ? await db
        .selectFrom("services")
        .select("name")
        .where("organizer_id", "=", booking.organizer_id)
        .where("id", "in", ids)
        .orderBy("name")
        .execute()
    : [];

  return {
    eventType: booking.event_type,
    ...quotationSchedule(schedule, agreed),
    guestCount: resolved.guestCount ?? null,
    venue: resolved.venue ?? null,
    packageName: pkg.name,
    agreedPackageName: agreed.packageName,
    agreedServices: agreed.services,
    budget: resolved.budget ?? null,
    requestedServices: submitted.services ?? null,
    services: included.map((s) => s.name),
    setupWindow: resolved.setupWindow ?? null,
    commitments: resolved.commitments ?? null,
    terms,
  };
}

export function quotationScopeRevision(scope: EventScope) {
  return createHash("sha256")
    .update(JSON.stringify({ ...scope, terms: null }))
    .digest("hex");
}
