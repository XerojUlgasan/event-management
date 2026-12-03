import { sql, type Expression } from "kysely";
import { initialOrganizerId } from "../../constants/organizers.js";

export function canAdminAccessOrganizer(
  organizerId: Expression<string>,
  userId: string,
) {
  return sql<boolean>`(
    exists (
      select 1 from organizer_memberships
      where organizer_id = ${organizerId} and user_id = ${userId}::uuid
        and role = 'admin'
    ) or (
      ${organizerId} = ${initialOrganizerId}::uuid
      and not exists (select 1 from organizers where id <> ${initialOrganizerId}::uuid)
    )
  )`;
}
