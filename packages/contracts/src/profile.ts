import { z } from "zod";
import { subscriptionStatuses } from "./subscription-status.js";

export const organizerSummarySchema = z.object({
  id: z.string().uuid(),
  slug: z.string(),
  name: z.string(),
});

const membershipBase = organizerSummarySchema.extend({
  isPublic: z.boolean(),
  setupRequired: z.boolean(),
  status: z.enum(subscriptionStatuses),
});

export const organizerMembershipSchema = membershipBase.extend({
  role: z.enum(["admin", "owner"]),
  expiresAt: z.string().nullable(),
  graceEndsAt: z.string().nullable(),
});

export const organizerInquiryMembershipSchema = membershipBase.extend({
  role: z.literal("customer"),
});

export const profileSchema = z.object({
  id: z.string().uuid(),
  firebaseUid: z.string().nullable(),
  hasPassword: z.boolean(),
  email: z.string(),
  displayName: z.string().nullable(),
  role: z.enum(["admin", "customer", "super_admin"]),
  organizerMemberships: z.array(organizerMembershipSchema),
  organizerInquiryMemberships: z.array(organizerInquiryMembershipSchema),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type Profile = z.infer<typeof profileSchema>;

export type OrganizerSummary = z.infer<typeof organizerSummarySchema>;

export type OrganizerMembership =
  | z.infer<typeof organizerMembershipSchema>
  | z.infer<typeof organizerInquiryMembershipSchema>;
