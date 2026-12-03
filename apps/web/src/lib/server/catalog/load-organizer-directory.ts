import type { OrganizerMembership } from "../../data/auth/session";
import { getServerApiUrl } from "../http/api-url";

export type DirectoryOrganizer = OrganizerMembership & {
  description: string;
  location: string;
  imageUrl: string | null;
};

export async function loadOrganizerDirectory() {
  const response = await fetch(`${getServerApiUrl()}/organizer-directory`);

  if (!response.ok)
    throw new Error(`Organizer directory request failed (${response.status})`);

  const { organizers }: { organizers: DirectoryOrganizer[] } =
    await response.json();

  return organizers;
}
