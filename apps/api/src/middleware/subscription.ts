import type { SubscriptionAction } from "@event-management/contracts/subscription-status";

export function requiredSubscriptionAction(
  method: string,
  requestPath: string,
): SubscriptionAction | null {
  if (["GET", "HEAD", "OPTIONS"].includes(method)) return null;

  const path = requestPath.replace(/^\/v1(?=\/)/, "");

  if (method === "POST") {
    if (/^\/admin\/conversations\/[^/]+\/read\/?$/.test(path)) return null;

    if (
      /^\/(?:organizer-operations|admin)\/conversations\/[^/]+\/messages\/?$/.test(
        path,
      ) ||
      /^\/organizer-workspaces\/[^/]+\/conversations\/[^/]+\/messages\/?$/.test(
        path,
      )
    )
      return "message";

    if (/^\/organizer-operations\/subscription\/checkout\/?$/.test(path))
      return "renew";
  }

  return "manage";
}
