import { z } from "@hono/zod-openapi";
import type { Kysely, Selectable } from "kysely";
import type { DB, Users } from "../../db/types.js";
import { listOrganizerInquiryMembershipsData } from "../../data/auth/list-organizer-inquiry-memberships.js";

export const errorSchema = z.object({ error: z.string() });

export {
  organizerSummarySchema,
  profileSchema,
} from "@event-management/contracts/profile";
import type { Profile } from "@event-management/contracts/profile";

export type { Profile } from "@event-management/contracts/profile";

export async function toProfile(
  db: Kysely<DB>,
  row: Selectable<Users>,
): Promise<Profile> {
  const role =
    row.role === "admin" || row.role === "super_admin" ? row.role : "customer";

  const memberships = await listOrganizerInquiryMembershipsData(
    db,
    row.id,
    role,
  ).execute();

  return {
    id: row.id,
    firebaseUid: row.firebase_uid,
    hasPassword: row.password_hash !== null,
    email: row.email,
    displayName: row.display_name,
    role,
    organizerMemberships: memberships.flatMap((membership) =>
      membership.role === "customer"
        ? []
        : [
            {
              ...membership,
              role: membership.role,
              expiresAt: membership.expiresAt
                ? new Date(membership.expiresAt).toISOString()
                : null,
              graceEndsAt: membership.graceEndsAt
                ? new Date(membership.graceEndsAt).toISOString()
                : null,
            },
          ],
    ),
    organizerInquiryMemberships: memberships.flatMap((membership) =>
      membership.role === "customer"
        ? [
            {
              id: membership.id,
              slug: membership.slug,
              name: membership.name,
              role: membership.role,
              isPublic: membership.isPublic,
              setupRequired: membership.setupRequired,
              status: membership.status,
            },
          ]
        : [],
    ),
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}
