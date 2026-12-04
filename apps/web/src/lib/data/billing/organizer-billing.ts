import { request } from "../../http/request";

export type OrganizerBilling = {
  tier: {
    key: string;
    name: string;
    amountCentavos: number;
    currency: "PHP";
    interval: "month";
  };
  checkoutAvailable: boolean;
  subscription: null | {
    id: string;
    status:
      | "incomplete"
      | "incomplete_cancelled"
      | "active"
      | "past_due"
      | "unpaid"
      | "cancelled";
    currentPeriodStart: string | null;
    currentPeriodEnd: string | null;
  };
  invoices: Array<{
    id: string;
    amountCentavos: number;
    currency: "PHP";
    status: "draft" | "open" | "paid" | "void";
    dueDate: string | null;
    paidAt: string | null;
  }>;
};

function billingRequest<T>(slug: string, path = "", body?: object) {
  return request<T>(`/organizer/billing${path}`, body, undefined, undefined, {
    "X-Organizer-Slug": slug,
  });
}

export const getOrganizerBilling = (slug: string) =>
  billingRequest<OrganizerBilling>(slug);

export const startOrganizerCheckout = (slug: string) =>
  billingRequest<{ redirectUrl: string | null }>(slug, "/checkout", {});

export const cancelOrganizerSubscription = (
  slug: string,
  subscriptionId: string,
) => billingRequest<OrganizerBilling>(slug, "/cancel", { subscriptionId });
