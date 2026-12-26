import { z } from "@hono/zod-openapi";
import type { Kysely, Selectable } from "kysely";
import type { DB, Users } from "../../db/types.js";
import { listOrganizerInquiryMembershipsData } from "../../data/auth/list-organizer-inquiry-memberships.js";

export const errorSchema = z.object({ error: z.string() });

export const organizerSummarySchema = z.object({
  id: z.string().uuid(),
  slug: z.string(),
  name: z.string(),
});

const organizerMembershipSchema = organizerSummarySchema.extend({
  role: z.enum(["admin", "owner"]),
  isPublic: z.boolean(),
  setupRequired: z.boolean(),
  subscriptionExpired: z.boolean(),
});

export const profileSchema = z.object({
  id: z.string().uuid(),
  firebaseUid: z.string().nullable(),
  hasPassword: z.boolean(),
  email: z.string(),
  displayName: z.string().nullable(),
  role: z.enum(["admin", "customer", "super_admin"]),
  organizerMemberships: z.array(organizerMembershipSchema),
  organizerInquiryMemberships: z.array(
    organizerMembershipSchema.extend({ role: z.literal("customer") }),
  ),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type Profile = z.infer<typeof profileSchema>;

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
        : [{ ...membership, role: membership.role }],
    ),
    organizerInquiryMemberships: memberships.flatMap((membership) =>
      membership.role === "customer"
        ? [{ ...membership, role: membership.role }]
        : [],
    ),
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}
