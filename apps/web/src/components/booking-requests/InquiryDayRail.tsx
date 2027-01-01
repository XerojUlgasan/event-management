import { useLayoutEffect, useRef } from "react";
import type { BookingEventDay } from "@event-management/contracts/booking-requests";
import type { InquiryWorkflow } from "@event-management/contracts/inquiry-workflow";
import { Badge, Button } from "@event-management/ui";
import { bookingEventDayStatusLabels } from "./BookingRequestDisplay";
import { formatEnPh } from "../../lib/utils/formatting/dates";
import { planningDayTimes } from "./InquiryDaySchedule";
import { canPlanDays } from "./planning-access";
import type { DayCommand } from "./planning-command";

export const isPastPlanningDay = ({ status }: BookingEventDay) =>
  status === "moved" || status === "cancelled" || status === "declined";

export function InquiryDayRail({
  lineId,
  manageBlocked,
  state,
  selectedId,
  pending,
  onSelect,
  onCommand,
  customer = false,
}: {
  lineId: string | undefined;
  manageBlocked: string | undefined;
  state: Pick<
    InquiryWorkflow,
    | "days"
    | "dayDecisions"
    | "bookingTimeZone"
    | "canManageDays"
    | "terminalState"
  >;
  customer?: boolean;
  selectedId?: string;
  pending: boolean;
  onSelect: (id: string) => void;
  onCommand: (command: DayCommand, trigger: HTMLElement) => void;
}) {
  const rail = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    const element = rail.current;

    if (!element) return;

    function revealSelection() {
      const selected = element?.querySelector<HTMLElement>(
        '.planning-day-choice[aria-pressed="true"]',
      );

      if (selected) revealDay(selected);
    }

    revealSelection();

    // The dialog and inactive tabs can have zero width when this runs.
    const observer = new window.ResizeObserver(revealSelection);
    observer.observe(element);

    return () => observer.disconnect();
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

  const total = scheduled + requested.length;

  const list = (days: BookingEventDay[]) => (
    <ul className="planning-day-list">
      {days.map((day) => {
        const selected = selectedId === day.id;
        const ready = confirmed.has(day.id);
        const time = planningDayTimes(day, state.bookingTimeZone);
        const civil = new Date(day.date);
        const requested = day.status === "requested";

        const label = customer
          ? bookingEventDayStatusLabels[day.status]
          : requested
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
              onFocus={(event) => revealDay(event.currentTarget)}
              onClick={(event) => {
                revealDay(event.currentTarget);
                onSelect(day.id);
              }}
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
                  {time.start || time.end
                    ? `${time.start?.clock ?? "Not set"} – ${time.end?.clock ?? "Not set"}`
                    : "Not set"}
                </small>
                {time.start &&
                  time.end &&
                  time.end.date !== time.start.date && (
                    <small>
                      Ends{" "}
                      {formatEnPh(new Date(time.end.date), {
                        timeZone: "UTC",
                        month: "short",
                        day: "numeric",
                      })}
                    </small>
                  )}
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
        <h2 tabIndex={-1}>Event days</h2>
        {!customer && canPlanDays(state) && (
          <Button
            aria-describedby={manageBlocked ? lineId : undefined}
            size="small"
            variant="secondary"
            icon="plus"
            disabled={!!manageBlocked || pending}
            data-planning-action="add"
            onClick={(event) => onCommand({ kind: "add" }, event.currentTarget)}
          >
            Add day
          </Button>
        )}
      </div>
      {list(active)}
      {!customer && requested.length > 0 && (
        <p className="planning-muted">
          {scheduled + requested.filter(({ id }) => confirmed.has(id)).length}{" "}
          of {total} {total === 1 ? "day" : "days"} confirmed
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
    </aside>
  );
}

function revealDay(button: HTMLElement) {
  const list = button.closest("ul");

  if (!list || list.scrollWidth <= list.clientWidth) return;

  const gutter =
    parseFloat(window.getComputedStyle(list).paddingInlineStart) || 0;
  const viewport = list.getBoundingClientRect();
  const card = button.getBoundingClientRect();

  if (
    card.left >= viewport.left + gutter &&
    card.right <= viewport.right - gutter
  )
    return;

  list.scrollTo({
    left: list.scrollLeft + card.left - viewport.left - gutter,
    behavior: "instant",
  });
}
