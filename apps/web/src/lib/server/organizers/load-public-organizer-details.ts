import { publicOrganizerDetailsResponseSchema } from "@event-management/contracts/organizer-details";
import { getServerApiUrl } from "../http/api-url";

export async function loadPublicOrganizerDetails(slug: string) {
  try {
    const response = await fetch(
      `${getServerApiUrl()}/public/organizers/${encodeURIComponent(slug)}/details`,
      { cache: "no-store", signal: AbortSignal.timeout(3000) },
    );

    if (!response.ok) return null;

    return publicOrganizerDetailsResponseSchema.parse(await response.json())
      .details;
  } catch {
    // Public catalog browsing remains available if the details lookup fails.
    return null;
  }
}
