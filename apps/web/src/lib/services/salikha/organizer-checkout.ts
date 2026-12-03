import type { DemoOrganizer } from "../../../demo/salikha/organizers";

export const slugHoldDuration = 10 * 60 * 1000;

export function hasActiveSlugHold(organizer: DemoOrganizer, now: number) {
  return (
    organizer.pendingPlan !== null &&
    organizer.slugHoldUntil !== null &&
    organizer.slugHoldUntil > now
  );
}

export function slugProblem(
  organizers: DemoOrganizer[],
  id: string,
  slug: string,
  now: number,
): string | null {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    return "Use lowercase letters or numbers with single hyphens between words.";
  }

  if (organizers.some((item) => item.id !== id && item.slug === slug)) {
    return "That address is already claimed by another organizer.";
  }

  if (
    organizers.some(
      (item) =>
        item.id !== id &&
        item.preferredSlug === slug &&
        hasActiveSlugHold(item, now),
    )
  ) {
    return "That address is temporarily held by another organizer.";
  }

  return null;
}

export function publishingProblem(organizer: DemoOrganizer) {
  if (organizer.suspended) return "This workspace is suspended.";

  if (organizer.verification !== "approved")
    return "Complete organizer verification first.";

  if (!organizer.plan || !organizer.slug)
    return "Activate a plan and claim a storefront address first.";

  return null;
}
