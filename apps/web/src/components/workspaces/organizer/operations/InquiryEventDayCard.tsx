import { Button, Icon } from "@event-management/ui";
import { formatEnPh } from "../../../../lib/utils/formatting/dates";
import "../../../../styles/workspaces/organizer/inquiry-event-day-card.css";

export function InquiryEventDayCard({
  date,
  status,
  selected,
  controls,
  onSelect,
  positive = false,
  showCheck = false,
  disabled = false,
}: {
  date: string;
  status: string;
  selected: boolean;
  controls: string;
  onSelect: () => void;
  positive?: boolean;
  showCheck?: boolean;
  disabled?: boolean;
}) {
  const day = new Date(date);

  return (
    <Button
      variant="plain"
      className="inquiry-event-day-card"
      aria-pressed={selected}
      aria-controls={controls}
      aria-label={`${formatEnPh(day, { timeZone: "UTC", dateStyle: "long" })}, ${status}`}
      disabled={disabled}
      onClick={onSelect}
    >
      <time dateTime={date}>
        <small>{formatEnPh(day, { timeZone: "UTC", month: "short" })}</small>
        {day.getUTCDate()}
      </time>
      <span>
        <strong>{formatEnPh(day, { timeZone: "UTC", weekday: "long" })}</strong>
        <small data-ready={positive}>
          {showCheck && <Icon name="check" size={14} />}
          {status}
        </small>
      </span>
      <Icon name="chevron" size={16} />
    </Button>
  );
}
