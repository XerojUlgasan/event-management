import {
  organizerSchema,
  organizerSlugHeader,
  type Organizer,
} from "@event-management/contracts/organizers";
import {
  isOrganizerSlug,
  type OrganizerSlug,
} from "../../services/organizers/branding";
import { getServerApiUrl } from "../http/api-url";

export type { Organizer };

export async function loadOrganizer(slug: string): Promise<Organizer | null> {
  if (!isOrganizerSlug(slug)) return null;

  const response = await fetch(`${getServerApiUrl()}/organizer`, {
    headers: { [organizerSlugHeader]: slug },
    cache: "no-store",
    signal: AbortSignal.timeout(3000),
  });

  if (response.status === 404) return null;

  if (!response.ok) throw new Error("Organizer information is unavailable.");

  const result = organizerSchema.safeParse(await response.json());

  if (result.success && result.data.slug === slug && result.data.name.trim())
    return { slug, name: result.data.name.trim() };

  throw new Error("The organizer API returned an invalid profile.");
}

export async function getOrganizerAdminAccess(
  slug: OrganizerSlug,
  cookie: string,
) {
  if (!cookie) return "signed-out";

  const response = await fetch(`${getServerApiUrl()}/me`, {
    headers: { cookie, [organizerSlugHeader]: slug },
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
