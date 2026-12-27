import { formatClockTime, formatEnPh } from "../formatting/dates";
import { formatBudget } from "../formatting/money";

function displayDate(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? formatEnPh(new Date(value), { timeZone: "UTC", dateStyle: "long" })
    : value;
}

export function formatWorkflowValue(
  label: string,
  value: string | number | null | undefined,
) {
  const text = String(value ?? "Not provided");

  switch (label) {
    case "Budget":
      return formatBudget(text);
    case "Start":
    case "End":
    case "Start time":
    case "End time":
      return formatClockTime(text);
    case "Time":
      return text.replace(/^\d{2}:\d{2}(?=\s|$)/, formatClockTime);
    case "Date":
    case "End date":
      return displayDate(text).replace(
        /\((\d{2}:\d{2})–(\d{2}:\d{2})\)/g,
        (_, start, end) =>
          `(${formatClockTime(start)}–${formatClockTime(end)})`,
      );
    default:
      return text;
  }
}
