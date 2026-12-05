import type { OrganizerSummary } from "../auth/session";

export type PlatformOrganizer = OrganizerSummary & {
  location: string;
  description: string;
  imageUrl: string | null;
  publishedAt: string | null;
};

export type PlatformSubscription = {
  organizerId: string;
  organizerName: string;
  planCode: string | null;
  expiresAt: string | null;
};

export type PlatformOrganizerResponse = {
  organizers: PlatformOrganizer[];
};

export type PlatformSubscriptionResponse = {
  subscriptions: PlatformSubscription[];
  asOf: string;
};
