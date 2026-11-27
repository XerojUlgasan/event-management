import type { Organizer } from "@event-management/contracts/organizers";
import { loadOrganizer } from "../organizers/load-organizer";

type OrganizerResult =
  | { status: 200; organizer: Organizer }
  | { status: 404 | 503; organizer?: undefined };

export async function resolveOrganizer(
  slug: string | undefined,
): Promise<OrganizerResult> {
  if (!slug) return { status: 404 };

  try {
    const organizer = await loadOrganizer(slug);

    return organizer ? { status: 200, organizer } : { status: 404 };
  } catch {
    return { status: 503 };
  }
}
