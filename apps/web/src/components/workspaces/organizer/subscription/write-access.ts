import { createContext, useContext } from "react";
import { useOptionalSubscription } from "./SubscriptionContext";

/**
 * Why organizer writes are blocked, or undefined when they are allowed.
 * Without a provider (platform admin pages) nothing is blocked; the API still
 * enforces the subscription rule.
 */
export function useWriteAccess() {
  const access = useOptionalSubscription();
  const reason = access?.failed
    ? "Unable to check your subscription."
    : access?.status === null
      ? "Checking your subscription."
      : access?.status === "none"
        ? "Subscribe to continue."
        : "Renew to continue.";

  return {
    manageBlocked: access && !access.canManage ? reason : undefined,
    messageBlocked: access && !access.canMessage ? reason : undefined,
  };
}

/** Id of the visible reason line for the controls below, only while blocked. */
export const BlockedLineContext = createContext<string | undefined>(undefined);

export function useBlockedLineId() {
  return useContext(BlockedLineContext);
}
