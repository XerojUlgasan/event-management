import { useEffect, useRef, type MouseEvent, type ReactNode } from "react";
import type {
  EventPreparation,
  PreparationAction,
} from "@event-management/contracts/event-preparation";
import { Badge, Button, Input, Tabs } from "@event-management/ui";
import { calendarDateInTimeZone } from "@event-management/contracts/calendar-date";
import {
  formatEnPh,
  formatEnPhDate,
  formatEnPhDateTime,
} from "../../../../lib/utils/formatting/dates";
import type { PreparationEditor } from "./PreparationDialog";

export type PreparationDay = EventPreparation["days"][number];

type ListProps = {
  data: EventPreparation;
  busy: boolean;
  onEdit: (editor: PreparationEditor) => void;
};

type BookingListProps = ListProps & { clock: number };

type QuickSave = (action: PreparationAction) => Promise<void>;

function deadlineOrder(
  a: { dueAt: string | null },
  b: { dueAt: string | null },
) {
  if (!a.dueAt) return b.dueAt ? 1 : 0;

  if (!b.dueAt) return -1;

  return Date.parse(a.dueAt) - Date.parse(b.dueAt);
}

function overdue(dueAt: string | null, clock: number) {
  return dueAt !== null && Date.parse(dueAt) < clock;
}

function DateTime({
  value,
  zone,
  onDay,
}: {
  value: string | null;
  zone: string;
  onDay?: string;
}) {
  if (!value) return <span className="preparation-empty-value">—</span>;

  const date = new Date(value);

  return (
    <time dateTime={value}>
      {onDay && calendarDateInTimeZone(date, zone) === onDay
        ? formatEnPh(date, { timeStyle: "short", timeZone: zone })
        : formatEnPhDateTime(date, zone)}
    </time>
  );
}

function Column({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="preparation-cell">
      <span className="preparation-cell-label">{label}</span>
      {children}
    </div>
  );
}

function ListHeading({ columns }: { columns: string[] }) {
  return (
    <div className="preparation-row preparation-columns" aria-hidden="true">
      {columns.map((column) => (
        <span key={column}>{column}</span>
      ))}
    </div>
  );
}

function ListToolbar({
  summary,
  outstanding,
  action,
  busy,
  onAdd,
}: {
  summary: string;
  outstanding?: number;
  action: string;
  busy: boolean;
  onAdd: () => void;
}) {
  return (
    <div className="preparation-toolbar">
      <div className="preparation-count" role="status">
        <strong>{summary}</strong>
        {outstanding !== undefined && (
          <span>{outstanding} required outstanding</span>
        )}
      </div>
      <Button
        icon="plus"
        size="small"
        aria-disabled={busy || undefined}
        onClick={onAdd}
      >
        {action}
      </Button>
    </div>
  );
}

function RowTitle({
  busy,
  children,
  onClick,
}: {
  busy: boolean;
  children: ReactNode;
  onClick: () => void;
}) {
  return (
    <Button
      type="button"
      variant="plain"
      className="preparation-row-title"
      aria-disabled={busy || undefined}
      onClick={onClick}
    >
      {children}
    </Button>
  );
}

function useRowActionFocus(data: EventPreparation) {
  const pending = useRef<{
    trigger: HTMLButtonElement;
    title?: HTMLButtonElement | null;
  }>(null);

  useEffect(() => {
    const action = pending.current;
    pending.current = null;

    // A successful receipt, completion or reopen removes its action button.
    if (
      action &&
      !action.trigger.isConnected &&
      document.activeElement === document.body
    ) {
      action.title?.focus();
    }
  }, [data]);

  return (trigger: HTMLButtonElement) => {
    pending.current = {
      trigger,
      title: trigger.closest("li")?.querySelector(".preparation-row-title"),
    };
  };
}

export function Checklist({
  data,
  clock,
  busy,
  onEdit,
  onSave,
}: BookingListProps & { onSave: QuickSave }) {
  const tasks = data.tasks.toSorted(deadlineOrder);

  const incomplete = tasks.filter((task) => !task.completedAt);

  return (
    <>
      <ListToolbar
        summary={`${tasks.length - incomplete.length} of ${tasks.length} completed`}
        outstanding={incomplete.filter((task) => task.isRequired).length}
        action="Add task"
        busy={busy}
        onAdd={() => onEdit({ kind: "task" })}
      />
      {tasks.length ? (
        <div className="preparation-list preparation-checklist">
          <ListHeading columns={["Task", "Due date", "Required", "Status"]} />
          <ul role="list" aria-label="Preparation tasks">
            {tasks.map((task) => {
              const checked = task.completedAt !== null;
              const late = !checked && overdue(task.dueAt, clock);

              return (
                <li className="preparation-row" key={task.id}>
                  <div className="preparation-checklist-task">
                    <label className="preparation-check-target">
                      <Input
                        type="checkbox"
                        variant="plain"
                        aria-label={`${checked ? "Reopen" : "Complete"} ${task.task}`}
                        aria-disabled={busy || undefined}
                        checked={checked}
                        onChange={(event) => {
                          if (!busy)
                            void onSave({
                              kind: "set_task_completion",
                              id: task.id,
                              expectedUpdatedAt: task.updatedAt,
                              completed: event.currentTarget.checked,
                            });
                        }}
                      />
                    </label>
                    <RowTitle
                      busy={busy}
                      onClick={() => onEdit({ kind: "task", item: task })}
                    >
                      {task.task}
                    </RowTitle>
                  </div>
                  <Column label="Due date">
                    <DateTime value={task.dueAt} zone={data.timeZone} />
                  </Column>
                  <Column label="Required">
                    {task.isRequired ? "Yes" : "No"}
                  </Column>
                  <Column label="Status">
                    <Badge
                      tone={checked ? "success" : late ? "danger" : "neutral"}
                    >
                      {checked ? "Completed" : late ? "Overdue" : "Pending"}
                    </Badge>
                  </Column>
                </li>
              );
            })}
          </ul>
        </div>
      ) : (
        <p className="preparation-empty">No preparation tasks yet.</p>
      )}
    </>
  );
}

export function Requirements({ data, clock, busy, onEdit }: BookingListProps) {
  const rememberAction = useRowActionFocus(data);
  const requirements = data.requirements.toSorted(deadlineOrder);

  const outstanding = requirements.filter((item) => !item.receivedAt);

  return (
    <>
      <ListToolbar
        summary={`${requirements.length - outstanding.length} of ${requirements.length} received`}
        outstanding={outstanding.filter((item) => item.isRequired).length}
        action="Add requirement"
        busy={busy}
        onAdd={() => onEdit({ kind: "requirement" })}
      />
      {requirements.length ? (
        <div className="preparation-list preparation-requirements">
          <ListHeading
            columns={["Requirement", "Deadline", "Received via", "Status", ""]}
          />
          <ul role="list" aria-label="Customer requirements">
            {requirements.map((item) => {
              const received = item.receivedAt !== null;
              const late = !received && overdue(item.dueAt, clock);

              return (
                <li className="preparation-row" key={item.id}>
                  <div className="preparation-requirement-title">
                    <RowTitle
                      busy={busy}
                      onClick={() => onEdit({ kind: "requirement", item })}
                    >
                      {item.requirement}
                    </RowTitle>
                    <small>{item.isRequired ? "Required" : "Optional"}</small>
                  </div>
                  <Column label="Deadline">
                    <DateTime value={item.dueAt} zone={data.timeZone} />
                  </Column>
                  <Column label="Received via">
                    {item.receivedVia || (
                      <span className="preparation-empty-value">—</span>
                    )}
                  </Column>
                  <Column label="Status">
                    <Badge
                      tone={received ? "success" : late ? "danger" : "neutral"}
                    >
                      {received ? "Received" : late ? "Overdue" : "Pending"}
                    </Badge>
                  </Column>
                  {!received && (
                    <div className="preparation-row-actions">
                      <Button
                        variant="secondary"
                        size="small"
                        aria-disabled={busy || undefined}
                        onClick={(event) => {
                          if (busy) return;

                          rememberAction(event.currentTarget);
                          onEdit({ kind: "receipt", item });
                        }}
                      >
                        Mark received
                      </Button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ) : (
        <p className="preparation-empty">No customer requirements yet.</p>
      )}
    </>
  );
}

export function Timeline({
  data,
  days,
  day,
  busy,
  onDayChange,
  onEdit,
  onSave,
}: ListProps & {
  days: PreparationDay[];
  day?: PreparationDay;
  onDayChange: (id: string) => void;
  onSave: QuickSave;
}) {
  const rememberAction = useRowActionFocus(data);
  const dayPicker = useRef<HTMLDivElement>(null);

  useEffect(() => {
    dayPicker.current
      ?.querySelector('[aria-pressed="true"]')
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [day?.id]);

  if (!day)
    return (
      <p className="preparation-empty">
        Schedule an event day to start its timeline.
      </p>
    );

  const activities = data.activities
    .filter((item) => item.eventDayId === day.id)
    .toSorted((a, b) => Date.parse(a.scheduledAt) - Date.parse(b.scheduledAt));

  const completed = activities.filter(
    (item) => item.status === "completed",
  ).length;

  function changeStatus(
    event: MouseEvent<HTMLButtonElement>,
    action: PreparationAction,
  ) {
    if (busy) return;

    rememberAction(event.currentTarget);
    void onSave(action);
  }

  return (
    <>
      <div className="preparation-day-picker" ref={dayPicker}>
        <Tabs
          items={days.map((item) => ({
            value: item.id,
            label: (
              <>
                <time dateTime={item.day}>
                  {formatEnPhDate(new Date(`${item.day}T00:00:00Z`), "UTC")}
                </time>
                {days.some(
                  (other) => other.day === item.day && other.id !== item.id,
                ) && (
                  <>
                    {" · "}
                    <DateTime
                      value={item.startsAt}
                      zone={data.timeZone}
                      onDay={item.day}
                    />
                    {" – "}
                    <DateTime
                      value={item.endsAt}
                      zone={data.timeZone}
                      onDay={item.day}
                    />
                  </>
                )}
              </>
            ),
          }))}
          active={day.id}
          variant="segmented"
          aria-label="Scheduled event days"
          onChange={onDayChange}
        />
      </div>
      <ListToolbar
        summary={`${completed} of ${activities.length} completed`}
        action="Add activity"
        busy={busy}
        onAdd={() => onEdit({ kind: "activity", day })}
      />
      {activities.length ? (
        <div className="preparation-list preparation-timeline">
          <ListHeading
            columns={[
              "Scheduled time",
              "Activity",
              "Time finished",
              "Status",
              "",
            ]}
          />
          <ol role="list" aria-label="Timeline activities">
            {activities.map((item) => (
              <li className="preparation-row" key={item.id}>
                <Column label="Scheduled time">
                  <DateTime
                    value={item.scheduledAt}
                    zone={data.timeZone}
                    onDay={day.day}
                  />
                </Column>
                <RowTitle
                  busy={busy}
                  onClick={() => onEdit({ kind: "activity", day, item })}
                >
                  {item.activity}
                </RowTitle>
                <Column label="Time finished">
                  <DateTime
                    value={item.finishedAt}
                    zone={data.timeZone}
                    onDay={day.day}
                  />
                </Column>
                <Column label="Status">
                  <Badge
                    tone={item.status === "completed" ? "success" : "neutral"}
                  >
                    {item.status === "completed" ? "Completed" : "Pending"}
                  </Badge>
                </Column>
                <div className="preparation-row-actions">
                  {item.status === "completed" ? (
                    <>
                      <Button
                        variant="secondary"
                        size="small"
                        aria-disabled={busy || undefined}
                        onClick={() => onEdit({ kind: "finish", item })}
                      >
                        Edit finish time
                      </Button>
                      <Button
                        variant="ghost"
                        size="small"
                        aria-disabled={busy || undefined}
                        onClick={(event) =>
                          changeStatus(event, {
                            kind: "reopen_activity",
                            id: item.id,
                            expectedUpdatedAt: item.updatedAt,
                          })
                        }
                      >
                        Reopen
                      </Button>
                    </>
                  ) : (
                    <Button
                      variant="secondary"
                      size="small"
                      aria-disabled={busy || undefined}
                      onClick={(event) =>
                        changeStatus(event, {
                          kind: "complete_activity",
                          id: item.id,
                          expectedUpdatedAt: item.updatedAt,
                        })
                      }
                    >
                      Mark completed
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ol>
        </div>
      ) : (
        <p className="preparation-empty">No activities on this day yet.</p>
      )}
    </>
  );
}
