import type { OrganizerSummary } from "../auth/session";
import { request } from "../../http/request";

type Checkout = {
  paymentId: string;
  checkoutUrl: string;
  expiresAt: string;
};

export type OrganizerWorkspaceDraft = {
  status: "details" | "ready" | "open" | "processing" | "active";
  organizer: OrganizerSummary | null;
  needsDetails: boolean;
  plans: {
    code: string;
    name: string;
    amountMinor: number;
    currency: string;
    termMonths: number;
  }[];
  checkout: Checkout | null;
};

export function readOrganizerWorkspaceDraft(
  organizerId?: string,
  checkPayment = false,
) {
  const params = new URLSearchParams();

  if (organizerId) params.set("organizerId", organizerId);

  if (checkPayment) params.set("checkPayment", "1");

  return request<OrganizerWorkspaceDraft>(
    `/organizer-onboarding/draft${params.size ? `?${params}` : ""}`,
  );
}

export function saveOrganizerWorkspaceDraft(name: string, slug: string) {
  return request<{ organizer: OrganizerSummary }>(
    "/organizer-onboarding/draft",
    {
      name,
      slug,
    },
  );
}

export function startOrganizerWorkspaceCheckout(
  organizerId: string,
  planCode: string,
) {
  return request<Checkout>("/organizer-onboarding/checkout", {
    organizerId,
    planCode,
  });
}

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
