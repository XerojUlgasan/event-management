import type { VenueConflict } from "@event-management/contracts/venue-conflict";
import { localInput } from "../../../../lib/utils/event-days/event-day-time";
import {
  formatClockTime,
  formatEnPh,
} from "../../../../lib/utils/formatting/dates";
import "../../../../styles/workspaces/organizer/inquiry-confirmation.css";

export function venueConflictTime(
  conflict: Pick<VenueConflict, "startsAt" | "endsAt">,
  timeZone: string,
) {
  const startsAt = localInput(conflict.startsAt, timeZone);
  const endsAt = localInput(conflict.endsAt, timeZone);

  const date = (value: string) =>
    formatEnPh(new Date(`${value}T00:00:00Z`), {
      timeZone: "UTC",
      month: "long",
      day: "numeric",
    });

  const startDate = startsAt.slice(0, 10);
  const endDate = endsAt.slice(0, 10);
  const startTime = formatClockTime(startsAt.slice(11));
  const endTime = formatClockTime(endsAt.slice(11));

  return startDate === endDate
    ? `${date(startDate)}, ${startTime} – ${endTime}`
    : `${date(startDate)}, ${startTime} – ${date(endDate)}, ${endTime}`;
}

export function VenueConflictAlert({
  conflict,
  timeZone,
}: {
  conflict: VenueConflict;
  timeZone: string;
}) {
  return (
    <div className="venue-conflict-alert" role="alert">
      <p>This venue is full at this time.</p>
      <p>
        {venueConflictTime(conflict, timeZone)} · {conflict.taken} of{" "}
        {conflict.limit} taken
        {conflict.requested > 1 &&
          ` · this booking needs ${conflict.requested} more`}
      </p>
      <p>
        Includes setup and cleanup time. Choose another time, date or venue.
      </p>
    </div>
  );
}
