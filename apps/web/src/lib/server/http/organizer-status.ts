import {
  organizerSchema,
  organizerSlugHeader,
  type Organizer,
} from "@event-management/contracts/organizers";
import { organizerFromPath } from "../../navigation/organizer";
import { getServerApiUrl } from "./api-url";

type OrganizerResult =
  | { status: 200; organizer: Organizer }
  | { status: 404 | 503; organizer?: undefined };

export async function resolveOrganizer(
  slug: string | undefined,
): Promise<OrganizerResult> {
  if (!slug || organizerFromPath(`/${slug}/app`) !== slug)
    return { status: 404 };

  try {
    const response = await fetch(`${getServerApiUrl()}/organizer`, {
      headers: { [organizerSlugHeader]: slug },
    });

    if (!response.ok) return { status: response.status === 404 ? 404 : 503 };

    const result = organizerSchema.safeParse(await response.json());

    if (!result.success || result.data.slug !== slug) return { status: 503 };

    return { status: 200, organizer: result.data };
  } catch {
    return { status: 503 };
  }
}
