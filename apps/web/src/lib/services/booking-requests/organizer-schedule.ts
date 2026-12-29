import { getOrganizerSchedule } from "../../data/booking-requests/organizer-operations";

// A Sunday-to-Saturday row can cross a month (or year) boundary.
// Resolve all visible months together so a failed request never looks like a free day.
export async function loadScheduleMonths(slug: string, months: string[]) {
  const results = await Promise.all(
    months.map((month) => getOrganizerSchedule(slug, month)),
  );

  return results
    .flatMap((result) => result.eventDays)
    .filter((day) => day.status === "scheduled");
}
