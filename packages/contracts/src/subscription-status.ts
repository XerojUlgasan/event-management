export const subscriptionStatuses = [
  "none",
  "active",
  "grace",
  "expired",
] as const;

export type SubscriptionStatus = (typeof subscriptionStatuses)[number];

export type SubscriptionAction = "manage" | "message" | "renew";

export const subscriptionGraceMilliseconds = 7 * 24 * 60 * 60 * 1000;
export const subscriptionInactiveError = "subscription_inactive";

export const subscriptionAllowedActions: Record<
  SubscriptionStatus,
  readonly SubscriptionAction[]
> = {
  none: ["renew"],
  active: ["manage", "message", "renew"],
  grace: ["message", "renew"],
  expired: ["renew"],
};

export function can(
  status: SubscriptionStatus,
  action: SubscriptionAction,
): boolean {
  return subscriptionAllowedActions[status].includes(action);
}
