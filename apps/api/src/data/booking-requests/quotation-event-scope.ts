import { getInquiryAgreedScope } from "./get-inquiry-agreed-scope.js";
import { createHash } from "node:crypto";
import {
  calendarDateInTimeZone,
  zonedFormat,
  zonedPartValues,
} from "@event-management/contracts/calendar-date";
import type { InquiryAgreedScope } from "@event-management/contracts/inquiry-workflow";
import { storedSectionsSchema } from "@event-management/contracts/catalog-canvas";
import type { EventScope } from "@event-management/contracts/inquiry-confirmation";
import { inquiryDetailsSchema } from "@event-management/contracts/organizer-inquiry";
import type { Selectable, Transaction } from "kysely";
import type { BookingRequests, DB, Packages } from "../../db/types.js";
import { canvasServiceIds } from "../../utils/catalog-canvas.js";
import { z } from "zod";

type BookingSchedule = Pick<
  Selectable<BookingRequests>,
  "requested_days" | "preferred_date" | "starts_at" | "ends_at" | "time_zone"
>;

const savedDaysSchema = z.array(
  z.object({
    date: z.string(),
    startsAt: z.string().nullish(),
    endsAt: z.string().nullish(),
  }),
);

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
  const saved = savedDaysSchema.parse(booking.requested_days ?? []);
  const single = saved.length === 1 ? saved[0] : undefined;
  const timeZone = agreed?.timeZone ?? booking.time_zone;
  const eventTimes = {
    startTime: single?.startsAt ?? booking.starts_at?.toISOString() ?? null,
    endTime: single?.endsAt ?? booking.ends_at?.toISOString() ?? null,
  };

  const days = saved.map((day) => ({
    date: day.date,
    startTime: day.startsAt ?? eventTimes.startTime,
    endTime: day.endsAt ?? eventTimes.endTime,
  }));

  if (!days.length && booking.preferred_date)
    days.push({ date: booking.preferred_date, ...eventTimes });

  let selectedDays: NonNullable<EventScope["dayTimes"]> = days;

  if (agreed?.eventDate !== undefined) {
    const date = agreed.eventDate;

    const matchingDay = days.find((day) => day.date === date);

    selectedDays = date
      ? [
          matchingDay ?? {
            date,
            startTime: rescheduledClock(eventTimes.startTime, timeZone),
            endTime: rescheduledClock(eventTimes.endTime, timeZone),
            ...(days.length === 1 && {
              endDate: movedEndDate(
                days[0]!.date,
                eventTimes.endTime,
                date,
                timeZone,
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
  const details = booking.inquiry_details
    ? inquiryDetailsSchema.parse(booking.inquiry_details)
    : null;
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
  const agreed = await getInquiryAgreedScope(db, booking.id);

  const snapshot: EventScope = {
    eventType: booking.event_type ?? "Event",
    ...quotationSchedule(booking, agreed),
    guestCount: booking.guest_count,
    venue:
      details?.venue?.name ??
      details?.venueDetails ??
      booking.preferred_venue_location,
    packageName: pkg.name,
    services: included.map((s) => s.name),
    setupWindow: null,
    commitments: null,
    terms,
  };

  if (agreed) {
    for (const key of ["venue", "setupWindow", "commitments"] as const)
      if (agreed[key] !== undefined) snapshot[key] = agreed[key];

    if (agreed.guestCount !== undefined)
      snapshot.guestCount = agreed.guestCount;

    snapshot.agreedServices = agreed.services ?? null;
    snapshot.agreedPackageName = agreed.packageName ?? null;
  }

  return snapshot;
}

export function quotationScopeRevision(scope: EventScope) {
  return createHash("sha256")
    .update(JSON.stringify({ ...scope, terms: null }))
    .digest("hex");
}
