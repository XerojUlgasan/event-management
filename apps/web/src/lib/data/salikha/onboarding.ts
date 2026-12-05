import type { OrganizerMembership } from "../auth/session";
import { request } from "../../http/request";

export type OrganizerOnboardingStatus = {
  status: "ready" | "pending" | "setup" | "complete";
  organizer: OrganizerMembership | null;
};

type Checkout = {
  paymentId: string;
  checkoutUrl: string;
  expiresAt: string;
};

export type OrganizerSubscription = {
  planCode: string | null;
  expiresAt: string | null;
  active: boolean;
};

export function readOrganizerOnboarding() {
  return request<OrganizerOnboardingStatus>("/organizer-onboarding");
}

export function startStarterCheckout() {
  return request<Checkout>(
    "/organizer-onboarding/checkout",
    undefined,
    undefined,
    "POST",
  );
}

export function saveOrganizerBusinessName(name: string) {
  return request<{ organizer: OrganizerMembership }>(
    "/organizer-onboarding/business",
    { name },
    undefined,
    "PATCH",
  );
}

export function readOrganizerSubscription(slug: string) {
  return request<OrganizerSubscription>(
    "/organizer-operations/subscription",
    undefined,
    undefined,
    "GET",
    { "X-Organizer-Slug": slug },
  );
}

export function startOrganizerRenewal(slug: string) {
  return request<Checkout>(
    "/organizer-operations/subscription/checkout",
    undefined,
    undefined,
    "POST",
    { "X-Organizer-Slug": slug },
  );
}
