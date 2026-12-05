import { sql, type Expression } from "kysely";

export function canAdminAccessOrganizer(
  organizerId: Expression<string>,
  userId: string,
) {
  return sql<boolean>`(
    exists (
      select 1 from organizer_memberships
      where organizer_id = ${organizerId} and user_id = ${userId}::uuid
        and role = 'admin'
    )
  )`;
}
