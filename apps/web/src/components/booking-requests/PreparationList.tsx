import type { ReactNode } from "react";
import { calendarDateInTimeZone } from "@event-management/contracts/calendar-date";
import {
  formatEnPh,
  formatEnPhDateTime,
} from "../../lib/utils/formatting/dates";

export const timelineColumns = [
  "Activity",
  "Scheduled time",
  "Time finished",
] as const;

export function preparationTimeZone(zone: string) {
  return zone === "Asia/Manila" ? "PHT" : zone;
}

export function PreparationDateTime({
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

export function PreparationColumn({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <span className="preparation-cell">
      <span className="preparation-cell-label">{label}</span>
      {children}
    </span>
  );
}

export function PreparationListHeading({
  columns,
}: {
  columns: readonly string[];
}) {
  return (
    <div className="preparation-row preparation-columns" aria-hidden="true">
      {columns.map((column) => (
        <span key={column}>{column}</span>
      ))}
    </div>
  );
}
