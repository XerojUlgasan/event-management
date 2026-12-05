import {
  organizerDetailsResponseSchema,
  type OrganizerDetailsSave,
} from "@event-management/contracts/organizer-details";
import { request } from "../../http/request";

function detailsPath(slug: string) {
  return `/organizer-workspaces/${encodeURIComponent(slug)}/details`;
}

export async function loadOrganizerDetails(slug: string) {
  return organizerDetailsResponseSchema.parse(
    await request<unknown>(detailsPath(slug)),
  );
}

export async function saveOrganizerDetails(
  slug: string,
  payload: OrganizerDetailsSave,
) {
  return organizerDetailsResponseSchema.parse(
    await request<unknown>(detailsPath(slug), payload, undefined, "PUT"),
  );
}
