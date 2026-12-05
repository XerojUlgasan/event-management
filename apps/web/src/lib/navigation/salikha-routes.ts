/** Routes for the standalone organizer and platform workspace documents. */
export const organizerWorkspacesPath = "/app/organizers";

export const organizerInboxPath = `${organizerWorkspacesPath}/inbox`;

export const platformPath = "/app/platform";

export const organizerPricingPath = "/pricing";
export const starterCheckoutPath = "/app/home?checkout=starter";

export function organizerInboxHref(
  slug: string,
  conversationId?: string | null,
) {
  const params = new URLSearchParams({ organizer: slug });

  if (conversationId) params.set("conversation", conversationId);

  return `${organizerInboxPath}?${params}`;
}

export const platformOrganizersPath = `${platformPath}/organizers`;

export const platformSubscriptionsPath = `${platformPath}/subscriptions`;

export const platformCasesPath = `${platformPath}/cases`;

export const platformAuditPath = `${platformPath}/audit-log`;

export function organizerWorkspaceSegments(pathname: string) {
  const suffix = pathname
    .slice(organizerWorkspacesPath.length)
    .replace(/^\//, "")
    .replace(/\/$/, "");

  if (!suffix) return [];

  return suffix.split("/").map((segment) => {
    try {
      return decodeURIComponent(segment);
    } catch {
      return segment;
    }
  });
}

export function organizerWorkspaceHref(id: string) {
  return `${organizerWorkspacesPath}/${encodeURIComponent(id)}`;
}

export function organizerSetupHref(id: string) {
  return `${organizerWorkspaceHref(id)}/setup`;
}

export function organizerBillingHref(id: string) {
  return `${organizerWorkspaceHref(id)}/billing`;
}

export function platformOrganizerHref(id: string) {
  return `${platformOrganizersPath}/${encodeURIComponent(id)}`;
}

export function platformCaseHref(id: string) {
  return `${platformCasesPath}/${encodeURIComponent(id)}`;
}

export function organizerBookingHref(workspaceHref: string, id: string) {
  return `${workspaceHref}/bookings/${encodeURIComponent(id)}`;
}

export function organizerConversationHref(workspaceHref: string, id: string) {
  return `${workspaceHref}/messages?conversation=${encodeURIComponent(id)}`;
}

/** Null means no explicit selection; an empty or unknown ID remains explicit. */
export function organizerRecordSelection(
  section: "bookings" | "messages",
  pathname: string,
  search: string,
  workspaceHref: string,
): string | null {
  const params = new URLSearchParams(search);

  if (section === "messages") return params.get("conversation");

  const segments = organizerWorkspaceSegments(pathname);
  const workspace = organizerWorkspaceSegments(workspaceHref)[0];

  if (
    segments[0] === workspace &&
    segments[1] === "bookings" &&
    segments.length > 2
  )
    return segments[2];

  return params.get("inquiry");
}
