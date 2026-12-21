import { Dialog, Icon } from "@event-management/ui";
import type { OrganizerEventDay } from "../../../../lib/data/booking-requests/organizer-operations";
import {
  organizerBookingHref,
  organizerPreparationHref,
} from "../../../../lib/navigation/salikha-routes";
import { eventTime, manila } from "./schedule-time";

export function ScheduleEventDialog({
  day,
  color,
  workspaceHref,
  onClose,
}: {
  day: OrganizerEventDay;
  color: string;
  workspaceHref: string;
  onClose: () => void;
}) {
  const zone = day.timeZone ?? manila;
  const time = eventTime(day, zone);

  return (
    <Dialog
      className="event-grid-dialog"
      onClose={onClose}
      eyebrow={
        <span className={"event-grid-eyebrow " + color}>
          <i />
          Event details
        </span>
      }
      title={day.eventType?.trim() || "Event inquiry"}
      actions={
        <>
          {day.canPrepare && (
            <a
              className="event-grid-secondary"
              href={organizerPreparationHref(
                workspaceHref,
                day.inquiryId,
                day.id,
              )}
            >
              Open timeline
            </a>
          )}
          <a
            className="event-grid-primary"
            href={organizerBookingHref(
              workspaceHref,
              day.inquiryId,
              "booking",
              day.id,
            )}
          >
            Open inquiry
            <Icon name="chevron" size={16} />
          </a>
        </>
      }
    >
      <dl>
        <div>
          <dt>
            <Icon name="calendar" size={15} />
            Date
          </dt>
          <dd>{time.date}</dd>
        </div>
        <div>
          <dt>
            <Icon name="clock" size={15} />
            Time
          </dt>
          <dd>{time.label}</dd>
        </div>
        <div>
          <dt>
            <Icon name="person" size={15} />
            Contact
          </dt>
          <dd>{day.contactName?.trim() || "Contact not recorded"}</dd>
        </div>
        <div>
          <dt>
            <Icon name="globe" size={15} />
            Time zone
          </dt>
          <dd>
            {zone}
            {zone === manila ? " (UTC+8)" : ""}
          </dd>
        </div>
      </dl>
    </Dialog>
  );
}
