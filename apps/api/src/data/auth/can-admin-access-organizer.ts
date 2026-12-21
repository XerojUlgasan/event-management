import { sql, type Expression } from "kysely";

export function activeOrganizerManager(table: string) {
  const role = sql.ref(`${table}.role`);
  const activatedAt = sql.ref(`${table}.activated_at`);

  return sql<boolean>`(${role} = 'admin' OR (${role} = 'owner' AND ${activatedAt} IS NOT NULL))`;
}

export function canAdminAccessOrganizer(
  organizerId: Expression<string | null>,
  userId: string,
) {
  return sql<boolean>`(
    exists (
      select 1 from organizer_memberships
      where organizer_id = ${organizerId} and user_id = ${userId}::uuid
        and ${activeOrganizerManager("organizer_memberships")}
    )
  )`;
}
