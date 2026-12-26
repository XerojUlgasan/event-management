import { useLayoutEffect, useRef } from "react";
import type { BookingEventDay } from "@event-management/contracts/booking-requests";
import type { InquiryWorkflow } from "@event-management/contracts/inquiry-workflow";
import { Badge, Button } from "@event-management/ui";
import { bookingEventDayStatusLabels } from "../../../booking-requests/BookingRequestDisplay";
import { formatEnPh } from "../../../../lib/utils/formatting/dates";
import { planningDayTimes } from "./InquiryDaySchedule";
import type { DayCommand } from "./InquiryPlanning";

export const isPastPlanningDay = ({ status }: BookingEventDay) =>
  status === "moved" || status === "cancelled" || status === "declined";

export function InquiryDayRail({
  state,
  selectedId,
  pending,
  onSelect,
  onCommand,
}: {
  state: InquiryWorkflow;
  selectedId?: string;
  pending: boolean;
  onSelect: (id: string) => void;
  onCommand: (command: DayCommand) => void;
}) {
  const rail = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    const button = rail.current?.querySelector<HTMLElement>(
      '.planning-day-choice[aria-pressed="true"]',
    );
    const list = button?.closest("ul");

    if (!button || !list || list.scrollWidth <= list.clientWidth) return;

    const card = button.getBoundingClientRect();
    const viewport = list.getBoundingClientRect();

    if (card.right > viewport.right)
      list.scrollLeft += card.right - viewport.right + 4;
    else if (card.left < viewport.left)
      list.scrollLeft -= viewport.left - card.left + 4;
  }, [selectedId]);

  const active = state.days.filter((day) => !isPastPlanningDay(day));

  const past = state.days.filter(isPastPlanningDay);

  const confirmed = new Set(
    state.dayDecisions
      .filter(({ confirmedAt, blockedReason }) => confirmedAt && !blockedReason)
      .map((item) => item.eventDayId),
  );

  const requested = active.filter((day) => day.status === "requested");

  const scheduled = active.filter((day) => day.status === "scheduled").length;

  const canCancel =
    state.canManageDays &&
    (!state.terminalState || state.terminalState === "confirmed") &&
    active.some(
      ({ status }) => status === "scheduled" || status === "postponed",
    );

  const list = (days: BookingEventDay[]) => (
    <ul className="planning-day-list">
      {days.map((day) => {
        const selected = selectedId === day.id;
        const ready = confirmed.has(day.id);
        const time = planningDayTimes(day, state.bookingTimeZone);
        const civil = new Date(day.date);
        const requested = day.status === "requested";

        const label = requested
          ? ready
            ? "Confirmed"
            : "Needs decision"
          : bookingEventDayStatusLabels[day.status];
        const fullDate = formatEnPh(civil, {
          timeZone: "UTC",
          dateStyle: "full",
        });

        return (
          <li key={day.id}>
            <Button
              variant="plain"
              className="planning-day-choice"
              aria-label={`${fullDate} · ${label}`}
              aria-pressed={selected}
              onClick={() => onSelect(day.id)}
            >
              <time className="booking-day-tile" dateTime={day.date}>
                <span>
                  {formatEnPh(civil, { timeZone: "UTC", month: "short" })}
                </span>
                <strong>{civil.getUTCDate()}</strong>
              </time>
              <span className="planning-day-choice-copy">
                <strong>
                  {formatEnPh(civil, { timeZone: "UTC", weekday: "long" })}
                </strong>
                <small>
                  {time.start && time.end
                    ? `${time.start.clock} – ${time.end.clock}`
                    : "Time not set"}
                </small>
                <Badge
                  className={
                    day.status === "scheduled"
                      ? "planning-scheduled-badge"
                      : undefined
                  }
                  tone={
                    requested
                      ? ready
                        ? "success"
                        : "warning"
                      : day.status === "declined"
                        ? "danger"
                        : "neutral"
                  }
                >
                  {label}
                </Badge>
              </span>
            </Button>
          </li>
        );
      })}
    </ul>
  );

  return (
    <aside ref={rail} className="planning-day-rail" aria-label="Event days">
      <div className="planning-day-rail-header">
        <h2>Event days</h2>
        {state.canManageDays && !state.terminalState && (
          <Button
            size="small"
            variant="secondary"
            icon="plus"
            disabled={pending}
            onClick={() => onCommand({ kind: "add" })}
          >
            Add day
          </Button>
        )}
      </div>
      {list(active)}
      {requested.length > 0 && (
        <p className="planning-muted">
          {scheduled + requested.filter(({ id }) => confirmed.has(id)).length}{" "}
          of {scheduled + requested.length} days confirmed
        </p>
      )}
      {past.length > 0 && (
        <details
          className="planning-past-days"
          open={past.some(({ id }) => id === selectedId) || undefined}
        >
          <summary>Past and declined days</summary>
          {list(past)}
        </details>
      )}
      {canCancel && (
        <div className="planning-cancel-booking">
          <Button
            variant="link"
            disabled={pending}
            onClick={() => onCommand({ kind: "cancel-booking" })}
          >
            Cancel booking
          </Button>
        </div>
      )}
    </aside>
  );
}
