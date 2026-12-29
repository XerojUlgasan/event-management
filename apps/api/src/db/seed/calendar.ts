const DAY = 86_400_000;
const MANILA_OFFSET = 8 * 60 * 60 * 1000;

export function seedCalendar(now: Date) {
  const local = new Date(now.getTime() + MANILA_OFFSET);
  const year = local.getUTCFullYear();
  const month = local.getUTCMonth();
  const startMs = Date.UTC(year, month - 1, 1);
  const todayMs = Date.UTC(year, month, local.getUTCDate());
  const endMs = Date.UTC(year, month + 2, 0);

  const format = (ms: number) => new Date(ms).toISOString().slice(0, 10);

  const firstEvent = (index: number) => {
    // Space completed events through last month and the elapsed part of this one.
    if (index >= 11 && index <= 18) {
      const available = (todayMs - startMs) / DAY - 8;

      return startMs + (5 + Math.floor(((index - 11) * available) / 7)) * DAY;
    }

    if (index === 19) return todayMs;

    // Keep the upcoming confirmed dates distinct even at the end of February.
    if (index >= 20 && index <= 25)
      return todayMs + (3 + 4 * (index - 20)) * DAY;

    const firstFuture = todayMs + DAY;
    const lastStart = endMs - 2 * DAY;
    const slots = Math.floor((lastStart - firstFuture) / DAY) + 1;

    return firstFuture + Math.floor((((index * 17) % 60) * slots) / 60) * DAY;
  };

  return {
    start: format(startMs),
    today: format(todayMs),
    end: format(endMs),
    eventDate: (index: number, position: number) =>
      format(firstEvent(index) + position * DAY),
    // Reserve time for messages, revisions and decisions before the event.
    submittedAt(index: number) {
      const deadline = Math.min(todayMs, firstEvent(index));

      // Keep open deposit checkouts inside the quote's validity period.
      if (index >= 26 && index <= 28)
        return new Date(todayMs - (index - 23) * DAY + 3_600_000);

      const days = (deadline - startMs) / DAY - 3;

      return new Date(startMs + (1 + ((index * 13) % days)) * DAY + 3_600_000);
    },
  };
}
