import type { DirectoryOrganizer } from "../../data/catalog/public-discovery";
import { getServerApiUrl } from "../http/api-url";

export async function loadOrganizerDirectory() {
  const response = await fetch(`${getServerApiUrl()}/organizer-directory`);

  if (!response.ok)
    throw new Error(`Organizer directory request failed (${response.status})`);

  const { organizers }: { organizers: DirectoryOrganizer[] } =
    await response.json();

  return organizers;
}
