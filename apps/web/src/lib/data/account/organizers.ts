import type { Organizer } from "@event-management/contracts/organizers";
import { request } from "../../http/request";

export function getAccountOrganizers() {
  return request<{ organizers: Organizer[] }>("/account/organizers");
}
