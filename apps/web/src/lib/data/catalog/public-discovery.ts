import type { OrganizerCatalog } from "@event-management/contracts/organizer-catalog";
import { ApiError, request } from "../../http/request";
import type { OrganizerSummary } from "../auth/session";

export type DirectoryOrganizer = OrganizerSummary & {
  description: string;
  location: string;
  imageUrl: string | null;
};

export async function getPublicOrganizerDirectory() {
  const { organizers } = await request<{ organizers: DirectoryOrganizer[] }>(
    "/organizer-directory",
  );

  return organizers;
}

export async function getPublicOrganizerCatalog(slug: string) {
  try {
    return await request<OrganizerCatalog>(
      `/organizers/${encodeURIComponent(slug)}/catalog`,
    );
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;

    throw error;
  }
}
