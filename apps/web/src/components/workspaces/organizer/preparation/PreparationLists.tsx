import { useEffect, useRef, type ReactNode } from "react";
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
  onSave: (action: PreparationAction) => Promise<void>;
};

type BookingListProps = ListProps & { clock: number };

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

type ChecklistRow = {
  id: string;
  updatedAt: string;
  title: string;
  detail?: string;
  description?: string | null;
  isCustomerVisible: boolean;
  checked: boolean;
  late?: boolean;
  cells: [ReactNode, ReactNode];
  editor: PreparationEditor;
};

function ChecklistTable({
  target,
  columns,
  label,
  rows,
  emptyMessage,
  completedLabel = "Completed",
  completionVerb = "Complete",
  busy,
  onEdit,
  onSave,
}: Pick<ListProps, "busy" | "onEdit" | "onSave"> & {
  target: Extract<PreparationAction, { kind: "set_completion" }>["target"];
  columns: [string, string, string];
  label: string;
  rows: ChecklistRow[];
  emptyMessage: string;
  completedLabel?: string;
  completionVerb?: string;
}) {
  if (!rows.length) return <p className="preparation-empty">{emptyMessage}</p>;

  const List = target === "activity" ? "ol" : "ul";

  return (
    <div className="preparation-list">
      <ListHeading columns={[...columns, "Status", "Customer view"]} />
      <List role="list" aria-label={label}>
        {rows.map(
          ({
            id,
            updatedAt,
            title,
            detail,
            description,
            isCustomerVisible,
            checked,
            late,
            cells,
            editor,
          }) => (
            <li className="preparation-row" key={id}>
              <div className="preparation-checklist-task">
                <label className="preparation-check-target">
                  <Input
                    type="checkbox"
                    variant="plain"
                    aria-label={`${checked ? "Reopen" : completionVerb} ${title}`}
                    aria-disabled={busy || undefined}
                    checked={checked}
                    onChange={(event) => {
                      if (busy) return;

                      void onSave({
                        kind: "set_completion",
                        target,
                        id,
                        expectedUpdatedAt: updatedAt,
                        completed: event.currentTarget.checked,
                      });
                    }}
                  />
                </label>
                <div className="preparation-item-title">
                  <RowTitle busy={busy} onClick={() => onEdit(editor)}>
                    {title}
                  </RowTitle>
                  {detail && <small>{detail}</small>}
                  {description && <small>{description}</small>}
                </div>
              </div>
              <Column label={columns[1]}>{cells[0]}</Column>
              <Column label={columns[2]}>{cells[1]}</Column>
              <Column label="Status">
                <Badge tone={checked ? "success" : late ? "danger" : "neutral"}>
                  {checked ? completedLabel : late ? "Overdue" : "Pending"}
                </Badge>
              </Column>
              <div className="preparation-visibility">
                <span className="preparation-visibility-label">
                  Show to customer
                </span>
                <Button
                  variant="plain"
                  className="preparation-visibility-switch"
                  role="switch"
                  aria-label={`Show ${title} to customer`}
                  aria-checked={isCustomerVisible}
                  aria-disabled={busy || undefined}
                  onClick={() => {
                    if (busy) return;

                    void onSave({
                      kind: "set_visibility",
                      target,
                      id,
                      expectedUpdatedAt: updatedAt,
                      isCustomerVisible: !isCustomerVisible,
                    });
                  }}
                >
                  <span aria-hidden="true">
                    {isCustomerVisible ? "Shared" : "Private"}
                  </span>
                  <span
                    className="preparation-visibility-track"
                    aria-hidden="true"
                  >
                    <span />
                  </span>
                </Button>
              </div>
            </li>
          ),
        )}
      </List>
    </div>
  );
}

export function Checklist({
  data,
  clock,
  busy,
  onEdit,
  onSave,
}: BookingListProps) {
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
      <p className="preparation-sharing-hint">Notes stay private.</p>
      <ChecklistTable
        target="task"
        columns={["Task", "Due date", "Required"]}
        label="Preparation tasks"
        emptyMessage="No preparation tasks yet."
        rows={tasks.map((task) => ({
          id: task.id,
          updatedAt: task.updatedAt,
          title: task.task,
          isCustomerVisible: task.isCustomerVisible,
          checked: task.completedAt !== null,
          late: overdue(task.dueAt, clock),
          cells: [
            <DateTime value={task.dueAt} zone={data.timeZone} />,
            task.isRequired ? "Yes" : "No",
          ],
          editor: { kind: "task", item: task },
        }))}
        busy={busy}
        onEdit={onEdit}
        onSave={onSave}
      />
    </>
  );
}

export function Requirements({
  data,
  clock,
  busy,
  onEdit,
  onSave,
}: BookingListProps) {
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
      <p className="preparation-sharing-hint">
        Sharing includes the description. Notes stay private.
      </p>
      <ChecklistTable
        target="requirement"
        columns={["Requirement", "Deadline", "Received at"]}
        label="Customer requirements"
        emptyMessage="No customer requirements yet."
        completedLabel="Received"
        completionVerb="Mark received"
        rows={requirements.map((item) => ({
          id: item.id,
          updatedAt: item.updatedAt,
          title: item.requirement,
          detail: item.isRequired ? "Required" : "Optional",
          description: item.description,
          isCustomerVisible: item.isCustomerVisible,
          checked: item.receivedAt !== null,
          late: overdue(item.dueAt, clock),
          cells: [
            <DateTime value={item.dueAt} zone={data.timeZone} />,
            <DateTime value={item.receivedAt} zone={data.timeZone} />,
          ],
          editor: { kind: "requirement", item },
        }))}
        busy={busy}
        onEdit={onEdit}
        onSave={onSave}
      />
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
}) {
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
      <p className="preparation-sharing-hint">
        Sharing includes the description. Notes stay private.
      </p>
      <ChecklistTable
        target="activity"
        columns={["Activity", "Scheduled time", "Time finished"]}
        label="Timeline activities"
        emptyMessage="No activities on this day yet."
        rows={activities.map((item) => ({
          id: item.id,
          updatedAt: item.updatedAt,
          title: item.activity,
          description: item.description,
          isCustomerVisible: item.isCustomerVisible,
          checked: item.status === "completed",
          cells: [
            <DateTime
              value={item.scheduledAt}
              zone={data.timeZone}
              onDay={day.day}
            />,
            <DateTime
              value={item.finishedAt}
              zone={data.timeZone}
              onDay={day.day}
            />,
          ],
          editor: { kind: "activity", day, item },
        }))}
        busy={busy}
        onEdit={onEdit}
        onSave={onSave}
      />
    </>
  );
}
