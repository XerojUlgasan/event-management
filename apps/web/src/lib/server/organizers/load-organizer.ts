import {
  isOrganizerSlug,
  ORGANIZER_SLUG_HEADER,
  type OrganizerSlug,
} from "../../services/organizers/branding";
import { getServerApiUrl } from "../http/api-url";

export type Organizer = { slug: OrganizerSlug; name: string };

export async function loadOrganizer(slug: string): Promise<Organizer | null> {
  if (!isOrganizerSlug(slug)) return null;

  const response = await fetch(`${getServerApiUrl()}/organizer`, {
    headers: { [ORGANIZER_SLUG_HEADER]: slug },
    cache: "no-store",
    signal: AbortSignal.timeout(3000),
  });

  if (response.status === 404) return null;

  if (!response.ok) throw new Error("Organizer information is unavailable.");

  const data: unknown = await response.json();

  if (
    data &&
    typeof data === "object" &&
    "slug" in data &&
    data.slug === slug &&
    "name" in data &&
    typeof data.name === "string" &&
    data.name.trim()
  ) {
    return { slug, name: data.name.trim() };
  }

  throw new Error("The organizer API returned an invalid profile.");
}

export async function getOrganizerAdminAccess(
  slug: OrganizerSlug,
  cookie: string,
) {
  if (!cookie) return "signed-out";

  const response = await fetch(`${getServerApiUrl()}/me`, {
    headers: { cookie, [ORGANIZER_SLUG_HEADER]: slug },
    cache: "no-store",
    signal: AbortSignal.timeout(3000),
  });

  if (response.status === 401) return "signed-out";

  if (response.status === 403) return "forbidden";

  if (!response.ok) throw new Error("Organizer access could not be verified.");

  const profile: unknown = await response.json();

  if (profile && typeof profile === "object" && "role" in profile) {
    return profile.role === "admin" ? "admin" : "forbidden";
  }

  throw new Error("The organizer API returned an invalid account profile.");
}
