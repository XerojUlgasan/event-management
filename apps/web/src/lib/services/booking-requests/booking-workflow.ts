import { MAX_BOOKING_ADDON_SERVICES } from "@event-management/contracts/limits/booking-requests";
import {
  inquiryChoices,
  inquiryCollections,
  newInquiryDay,
  type BookingProgress,
  type InquiryCollection,
  type InquiryDay,
  type InquirySelection,
  type InquirySelections,
} from "../salikha/storefront-intent";

export const bookingSteps = ["choose", "details", "extras", "review"] as const;

export const emptySelections: InquirySelections = { services: [] };

export function initialBookingProgress(
  days: InquiryDay[],
  preferred?: InquiryCollection,
): BookingProgress {
  const first = days[0]?.selections ?? emptySelections;

  const primary =
    preferred ??
    inquiryCollections.find(
      (category) => inquiryChoices(first, category).length,
    ) ??
    null;

  return {
    step: primary || days.some(({ date }) => date) ? "details" : "choose",
    primary,
    startingSelections: primary
      ? setCategory(emptySelections, primary, inquiryChoices(first, primary))
      : emptySelections,
    multi: days.length > 1,
  };
}

export function setCategory(
  selections: InquirySelections,
  category: InquiryCollection,
  items: InquirySelection[],
): InquirySelections {
  if (category === "packages") return { ...selections, package: items[0] };

  if (category === "venues") return { ...selections, venue: items[0] };

  return { ...selections, services: items };
}

export function datedDay(date: string, progress: BookingProgress): InquiryDay {
  return { ...newInquiryDay(), date, selections: progress.startingSelections };
}

export function sameCategory(
  a: InquirySelections,
  b: InquirySelections,
  category: InquiryCollection,
) {
  const items = inquiryChoices(a, category);
  const other = inquiryChoices(b, category);

  return (
    items.length === other.length &&
    items.every((item) =>
      other.some(
        (value) =>
          item.id === value.id &&
          (("requestedHours" in item ? item.requestedHours : "") || "") ===
            (("requestedHours" in value ? value.requestedHours : "") || "") &&
          (("notes" in item ? item.notes : "") || "") ===
            (("notes" in value ? value.notes : "") || "") &&
          item.updatedAt === value.updatedAt,
      ),
    )
  );
}

export function replaceStartingSelection(
  days: InquiryDay[],
  progress: BookingProgress,
  category: InquiryCollection | null,
  items: InquirySelection[],
) {
  const startingSelections = category
    ? setCategory(emptySelections, category, items)
    : emptySelections;
  const { primary } = progress;
  const conflicts: InquiryDay[] = [];
  let exceedsServiceLimit = false;

  const next = days.map((day) => {
    let selections = day.selections;
    const inherited = primary
      ? sameCategory(selections, progress.startingSelections, primary)
      : true;

    if (primary && inherited) selections = setCategory(selections, primary, []);

    if (category && (category !== primary || inherited)) {
      const existing = inquiryChoices(selections, category);

      if (category === "services") {
        const additions = items.filter(
          ({ id }) => !existing.some((value) => value.id === id),
        );

        const merged = [...existing, ...additions];

        if (merged.length > MAX_BOOKING_ADDON_SERVICES)
          exceedsServiceLimit = true;

        selections = setCategory(selections, category, merged);
      } else if (!existing.length || existing[0]?.id !== items[0]?.id) {
        if (existing.length) conflicts.push(day);

        selections = setCategory(selections, category, items);
      }
    }

    return { ...day, selections };
  });

  return {
    days: next,
    progress: { ...progress, primary: category, startingSelections },
    conflicts,
    exceedsServiceLimit,
  };
}

export function bulkDayUpdate(
  days: InquiryDay[],
  source: InquiryDay,
  progress: BookingProgress,
  step: "details" | "extras",
) {
  const isDetails = step === "details";

  const categories = inquiryCollections.filter((category) =>
    isDetails ? category === progress.primary : category !== progress.primary,
  );

  const changed: InquiryDay[] = [];
  const conflicts: InquiryDay[] = [];
  let exceedsServiceLimit = false;

  const next = days.map((day) => {
    if (day.id === source.id) return day;

    let selections = day.selections;
    let conflict = false;
    const fields = isDetails
      ? { guestCount: source.guestCount, startTime: source.startTime }
      : {};
    const guestsChanged = isDetails && day.guestCount !== source.guestCount;
    const timeChanged =
      isDetails && (day.startTime || "") !== (source.startTime || "");
    conflict =
      (guestsChanged && !!day.guestCount) || (timeChanged && !!day.startTime);

    for (const category of categories) {
      const incoming = inquiryChoices(source.selections, category);
      const existing = inquiryChoices(day.selections, category);

      if (!isDetails && category === "services") {
        const merged = [
          ...existing,
          ...incoming.filter(
            ({ id }) => !existing.some((item) => item.id === id),
          ),
        ];

        if (merged.length > MAX_BOOKING_ADDON_SERVICES)
          exceedsServiceLimit = true;

        if (merged.length !== existing.length)
          selections = setCategory(selections, category, merged);
      } else if (
        (isDetails || incoming.length) &&
        !sameCategory(day.selections, source.selections, category)
      ) {
        if (
          existing.length &&
          !sameCategory(day.selections, progress.startingSelections, category)
        )
          conflict = true;

        selections = setCategory(selections, category, incoming);
      }
    }

    if (selections === day.selections && !guestsChanged && !timeChanged)
      return day;

    changed.push(day);

    if (conflict) conflicts.push(day);

    return { ...day, ...fields, selections };
  });

  return { days: next, changed, conflicts, exceedsServiceLimit };
}

export function bookingSelectionEdit(
  days: InquiryDay[],
  progress: BookingProgress,
  id?: string,
): BookingProgress {
  for (const day of days) {
    const category = inquiryCollections.find((value) =>
      inquiryChoices(day.selections, value).some((item) => item.id === id),
    );

    if (category) {
      return {
        ...progress,
        step: category === progress.primary ? "details" : "extras",
        activeDayId: day.id,
      };
    }
  }

  return { ...progress, step: "details" };
}
