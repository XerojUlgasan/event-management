export function formatEnPh(
  value: Date,
  options: Intl.DateTimeFormatOptions = {},
) {
  return new Intl.DateTimeFormat("en-PH", options).format(value);
}

export function formatEnPhDate(value: Date, timeZone?: string) {
  return formatEnPh(value, {
    dateStyle: "medium",
    ...(timeZone ? { timeZone } : {}),
  });
}

export function formatEnPhDateTime(value: Date, timeZone?: string) {
  return formatEnPh(value, {
    dateStyle: "medium",
    timeStyle: "short",
    ...(timeZone ? { timeZone } : {}),
  });
}

export function formatClockTime(value: string) {
  const match = /^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/.exec(value);

  if (!match) return value;

  // These values are already local clock times, so format without shifting them.
  const date = new Date(
    Date.UTC(2000, 0, 1, Number(match[1]), Number(match[2])),
  );

  return formatEnPh(date, {
    timeZone: "UTC",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
}

export const enPhDayFormatter = new Intl.DateTimeFormat("en-PH", {
  month: "short",
  day: "numeric",
  year: "numeric",
});

export const enPhTimeFormatter = new Intl.DateTimeFormat("en-PH", {
  hour: "numeric",
  minute: "2-digit",
});
