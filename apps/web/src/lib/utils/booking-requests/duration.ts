export function durationLabel(days: number | null, hours: number | null) {
  if (days == null) return "Unknown";

  const dayCount = `${days} ${days === 1 ? "day" : "days"}`;

  if (hours == null) return `${dayCount} · Hours unknown`;

  const amount = hours.toLocaleString("en-PH", { maximumFractionDigits: 2 });

  return `${dayCount} · ${amount} ${hours === 1 ? "hour" : "hours"}`;
}
