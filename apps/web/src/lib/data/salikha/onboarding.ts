import type { OrganizerSummary } from "../auth/session";
import { request } from "../../http/request";

export type OrganizerOnboardingStatus = {
  status: "ready" | "pending" | "setup" | "complete";
  organizer: OrganizerSummary | null;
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

export type StarterPaymentAttempt = {
  createdAt: string;
  amountMinor: number;
  currency: string;
  status: string;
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

export function saveOrganizerBusinessName(organizerId: string, name: string) {
  return request<{ organizer: OrganizerSummary }>(
    "/organizer-onboarding/business",
    { organizerId, name },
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

export function listStarterPaymentAttempts(slug: string) {
  return request<{ payments: StarterPaymentAttempt[] }>(
    "/organizer-operations/subscription/payments",
    undefined,
    undefined,
    "GET",
    { "X-Organizer-Slug": slug },
  );
}
