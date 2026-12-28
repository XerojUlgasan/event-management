import { useSubscription } from "./SubscriptionContext";

/**
 * Why organizer writes are blocked, or undefined when they are allowed.
 * Without a provider (platform admin pages) nothing is blocked; the API still
 * enforces the subscription rule.
 */
export function useWriteAccess() {
  let access: ReturnType<typeof useSubscription> | null;

  try {
    access = useSubscription();
  } catch {
    access = null;
  }

  const reason =
    access?.status === null
      ? "Checking your subscription."
      : access?.status === "none"
        ? "Subscribe to continue."
        : "Renew to continue.";

  return {
    manageBlocked: access && !access.canManage ? reason : undefined,
    messageBlocked: access && !access.canMessage ? reason : undefined,
  };
}
