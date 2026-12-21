export const routeFamilies = [
  { id: "guest-chat", prefixes: ["/v1/guest"] },
  { id: "staff-timeline", prefixes: ["/v1/staff-timeline"] },
  { id: "ai", prefixes: ["/v1/admin/ai/knowledge", "/v1/admin/ai/documents"] },
  {
    id: "ai-agent-settings",
    prefixes: ["/v1/admin/ai/agent-settings", "/v1/ai/agent-profile"],
  },
  {
    id: "organizers",
    prefixes: ["/v1/organizer-workspaces", "/v1/public/organizers"],
  },
  { id: "health", prefixes: ["/v1/health"] },
  { id: "webhooks", prefixes: ["/v1/webhooks"] },
  {
    id: "business-information",
    prefixes: ["/v1/business-information", "/v1/admin/business-information"],
  },
  {
    id: "catalog-media",
    prefixes: ["/v1/admin/catalog-media", "/v1/catalog-media"],
  },
  {
    id: "showcase",
    prefixes: [
      "/v1/admin/showcase-media",
      "/v1/admin/showcase-records",
      "/v1/showcase-records",
      "/v1/showcase-media",
    ],
  },
  {
    id: "services",
    prefixes: [
      "/v1/admin/services",
      "/v1/services",
      "/v1/admin/organizer-catalog/services",
    ],
  },
  {
    id: "packages",
    prefixes: [
      "/v1/admin/packages",
      "/v1/packages",
      "/v1/admin/organizer-catalog/packages",
    ],
  },
  {
    id: "booking-requests",
    prefixes: [
      "/v1/admin/booking-requests",
      "/v1/booking-requests",
      "/v1/quotations",
    ],
  },
  {
    id: "event-days",
    prefixes: ["/v1/admin/event-days"],
  },
  { id: "message-images", prefixes: ["/v1/message-images"] },
  { id: "messages", prefixes: ["/v1/admin/conversations", "/v1/messages"] },
  { id: "notifications", prefixes: ["/v1/notifications"] },
  { id: "auth", prefixes: ["/v1/auth", "/v1/me"] },
  { id: "platform", prefixes: ["/v1/platform", "/v1/organizer-directory"] },
  {
    id: "venues",
    prefixes: [
      "/v1/admin/venues",
      "/v1/admin/organizer-catalog",
      "/v1/organizers",
    ],
  },
  { id: "organizer-operations", prefixes: ["/v1/organizer-operations"] },
  { id: "organizer-onboarding", prefixes: ["/v1/organizer-onboarding"] },
  { id: "users", prefixes: ["/v1/admin/users"] },
] as const;

export type RouteFamilyId = (typeof routeFamilies)[number]["id"];

const prefixes = routeFamilies
  .flatMap((family) =>
    family.prefixes.map((prefix) => ({ id: family.id, prefix })),
  )
  .sort((left, right) => right.prefix.length - left.prefix.length);

function matchesPrefix(pathname: string, prefix: string) {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

export function matchRouteFamily(pathname: string): RouteFamilyId | null {
  if (
    /^\/v1\/organizers\/[^/]+\/(?:inquiries|change-requests(?:\/[^/]+\/decision)?)\/?$/.test(
      pathname,
    )
  )
    return "organizers";

  return (
    prefixes.find((entry) => matchesPrefix(pathname, entry.prefix))?.id ?? null
  );
}
