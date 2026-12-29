import "../../../../styles/workspaces/organizer/event-date-tile.css";
import { formatEnPh } from "../../../../lib/utils/formatting/dates";

export function EventDateTile({ value }: { value: string }) {
  const [year, , day] = value.split("-");
  const month = formatEnPh(new Date(value + "T00:00:00Z"), {
    month: "short",
    timeZone: "UTC",
  });

  return (
    <time dateTime={value} className="organizer-date-tile">
      <span>{month}</span>
      <b>{day}</b>
      <small>{year}</small>
    </time>
  );
}
