import { useMemo, useState } from "react";
import {
  Button,
  Dialog,
  Icon,
  MonthCalendar,
  PageHeader,
} from "@event-management/ui";
import type { OrganizerEventDay } from "../../../../lib/data/booking-requests/organizer-operations";
import { ScheduleGrid } from "./ScheduleGrid";
import "../../../../styles/workspaces/organizer/schedule.css";

export function ScheduleAgenda({
  month,
  today,
  eventDays,
  workspaceHref,
  error,
  retry,
  onMonthChange,
}: {
  month: string;
  today: string;
  eventDays?: OrganizerEventDay[];
  workspaceHref: string;
  error?: string;
  retry: () => void;
  onMonthChange: (month: string) => void;
}) {
  const [picker, setPicker] = useState(false);
  const [jump, setJump] = useState<{ date: string }>();
  const first = new Date(month + "-01T00:00:00Z");
  const label = first.toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });

  const scheduled = useMemo(
    () => eventDays?.filter((day) => day.status === "scheduled") ?? [],
    [eventDays],
  );

  const counts: Record<string, number> = {};

  for (const { day } of scheduled) counts[day] = (counts[day] ?? 0) + 1;

  function moveMonth(offset: number) {
    const date = new Date(first);
    date.setUTCMonth(date.getUTCMonth() + offset);
    setJump(undefined);
    onMonthChange(date.toISOString().slice(0, 7));
  }
  function jumpTo(date: string) {
    setPicker(false);
    setJump({ date });
    onMonthChange(date.slice(0, 7));
  }

  const goToday = () => jumpTo(today);

  return (
    <div className="organizer-schedule">
      <PageHeader
        title="Schedule"
        actions={
          <div className="event-grid-tools">
            <Button
              variant="plain"
              className="event-grid-ctrl"
              onClick={goToday}
            >
              Today
            </Button>
            <div className="event-grid-switch">
              <Button
                variant="plain"
                aria-label="Previous month"
                onClick={() => moveMonth(-1)}
              >
                <Icon name="chevron" className="event-grid-prev" size={16} />
              </Button>
              <Button
                variant="plain"
                className="event-grid-month"
                aria-label={"Jump to date, " + label}
                aria-haspopup="dialog"
                onClick={() => setPicker(true)}
              >
                <Icon name="calendar" size={15} />
                <span>{label}</span>
              </Button>
              <Button
                variant="plain"
                aria-label="Next month"
                onClick={() => moveMonth(1)}
              >
                <Icon name="chevron" size={16} />
              </Button>
            </div>
          </div>
        }
      />
      {error ? (
        <div role="alert" className="event-grid-empty">
          {error}
          <Button variant="secondary" onClick={retry}>
            Try again
          </Button>
        </div>
      ) : !eventDays ? (
        <p role="status">Loading calendar…</p>
      ) : scheduled.length ? (
        <ScheduleGrid
          key={month}
          month={month}
          today={today}
          jump={jump}
          eventDays={scheduled}
          workspaceHref={workspaceHref}
        />
      ) : (
        <div className="event-grid-board">
          <div className="event-grid-empty" role="status">
            <p>No events scheduled for {label}</p>
            <Button
              variant="plain"
              className="event-grid-ctrl"
              onClick={goToday}
            >
              Back to today
            </Button>
          </div>
        </div>
      )}
      {picker && (
        <Dialog
          className="event-grid-dialog event-grid-picker"
          onClose={() => setPicker(false)}
          title={label}
        >
          <MonthCalendar
            month={month}
            today={today}
            onMonthChange={onMonthChange}
            onDateSelect={jumpTo}
            counts={counts}
            countLabel="scheduled event day"
            countDisplay="populated"
          />
          <div className="event-grid-picker-foot">
            <span>Dots mark scheduled dates</span>
            <Button
              variant="plain"
              className="event-grid-ctrl"
              onClick={goToday}
            >
              Today
            </Button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
