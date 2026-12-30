import { useId } from "react";
import type {
  DailyCapacityAdvisory,
  DailyCapacityStatus,
} from "@event-management/contracts/daily-capacity";
import { Badge, Icon, Input } from "@event-management/ui";
import { bookingDate } from "../../../booking-requests/BookingRequestDisplay";
import "../../../../styles/workspaces/organizer/daily-capacity.css";

export function DailyCapacityCount({
  status,
  showVenue,
}: {
  status: DailyCapacityStatus;
  showVenue: boolean;
}) {
  if (status.limit === null) return null;

  const full = status.count >= status.limit;

  return (
    <Badge
      role="status"
      tone={full ? "warning" : "success"}
      className="daily-capacity-count"
    >
      <Icon name={full ? "alert" : "check"} size={16} />
      <span>
        {showVenue && `${status.venueName ?? "Venue"} · `}
        {bookingDate(status.date)} · {status.count} of {status.limit} booked
      </span>
    </Badge>
  );
}

export function DailyCapacityWarning({
  advisories,
  action,
  checked,
  disabled,
  onChange,
}: {
  advisories: DailyCapacityAdvisory[];
  action: "confirm" | "move";
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();

  if (!advisories.length) return null;

  return (
    <div className="daily-capacity-warning">
      <div role="alert" id={id}>
        <h3>
          <Icon name="alert" size={18} />
          Daily booking limit reached
        </h3>
        {advisories.map((advisory) => (
          <div key={advisory.acknowledgement} className="daily-capacity-row">
            <span>
              {advisory.venueName ?? "Venue"} · {bookingDate(advisory.date)}
            </span>
            <span className="daily-capacity-totals">
              <span>
                {advisory.count} of {advisory.limit} booked
              </span>
              <Icon name="arrow" size={15} />
              <strong>
                {advisory.projectedCount} if{" "}
                {action === "confirm" ? "confirmed" : "moved"}
              </strong>
            </span>
          </div>
        ))}
      </div>
      <label>
        <Input
          variant="plain"
          name="capacity"
          type="checkbox"
          aria-describedby={id}
          required
          checked={checked}
          disabled={disabled}
          onChange={(event) => onChange(event.target.checked)}
        />
        Allow overbooking
      </label>
    </div>
  );
}
