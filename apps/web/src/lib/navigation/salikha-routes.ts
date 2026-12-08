/** Routes for the standalone organizer and platform workspace documents. */
export const organizerWorkspacesPath = "/app/organizers";

export const organizerInboxPath = `${organizerWorkspacesPath}/inbox`;

export const platformPath = "/app/platform";

export const organizerStartPath = "/organizers/start";

export const starterSetupPath = `${organizerStartPath}?plan=starter`;

export function legacyStarterSetupPath(path: string, params: URLSearchParams) {
  if (!/^\/app\/home\/?$/.test(path) || params.get("checkout") !== "starter")
    return null;

  return params.get("return") === "payment"
    ? `${organizerStartPath}?return=payment`
    : starterSetupPath;
}

export function organizerInboxHref(
  organizerId: string,
  conversationId?: string | null,
) {
  const params = new URLSearchParams({ organizer: organizerId });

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

export function organizerBookingHref(workspaceHref: string, id: string) {
  return `${workspaceHref}/messages?inquiry=${encodeURIComponent(id)}`;
}

export function organizerMessagesHref(workspaceHref: string) {
  return `${workspaceHref}/messages`;
}

export function organizerConversationHref(workspaceHref: string, id: string) {
  return `${workspaceHref}/messages?conversation=${encodeURIComponent(id)}`;
}

export function organizerMessagesLocation(search: string) {
  const params = new URLSearchParams(search);
  const inquiryId = params.get("inquiry");

  return {
    inquiryId,
    conversationId: inquiryId === null ? params.get("conversation") : null,
  };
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
