/** Routes for the standalone organizer and platform workspace documents. */
export const organizerWorkspacesPath = "/app/organizers";

export const organizerInboxPath = `${organizerWorkspacesPath}/inbox`;

export const platformPath = "/app/platform";

export const legacyOrganizerStartPath = "/organizers/start";

export type OrganizerSetupLocation = {
  organizerId?: string;
  preferredPlan?: string;
  returningFromPayment?: boolean;
};

export function organizerSetupDialogHref({
  organizerId,
  preferredPlan,
  returningFromPayment,
}: OrganizerSetupLocation = {}) {
  const params = new URLSearchParams({ setup: "1" });

  if (organizerId) params.set("organizerId", organizerId);

  if (preferredPlan) params.set("plan", preferredPlan);

  if (returningFromPayment) params.set("return", "payment");

  return `${organizerWorkspacesPath}?${params}`;
}

export function organizerSetupLocation(params: URLSearchParams) {
  return {
    organizerId: params.get("organizerId") || undefined,
    preferredPlan: params.get("plan") || undefined,
    returningFromPayment: params.get("return") === "payment",
  };
}

export const organizerStartPath = organizerSetupDialogHref();

export const starterSetupPath = organizerSetupDialogHref({
  preferredPlan: "starter",
});

export function legacyStarterSetupPath(path: string, params: URLSearchParams) {
  if (!/^\/app\/home\/?$/.test(path) || params.get("checkout") !== "starter")
    return null;

  return params.get("return") === "payment"
    ? organizerSetupDialogHref({ returningFromPayment: true })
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

export function organizerBookingHref(
  workspaceHref: string,
  id: string,
  panel?: "booking" | "planning",
  eventDayId?: string,
) {
  const params = new URLSearchParams({ inquiry: id });

  if (panel) params.set("panel", panel);

  if (eventDayId) params.set("eventDayId", eventDayId);

  return `${workspaceHref}/messages?${params}`;
}

export function organizerPreparationHref(
  workspaceHref: string,
  bookingId: string,
  dayId?: string,
) {
  const path = `${workspaceHref}/preparation/${encodeURIComponent(bookingId)}`;

  return dayId ? `${path}?tab=timeline&day=${encodeURIComponent(dayId)}` : path;
}

export function organizerChangeRequestsHref(workspaceHref: string) {
  return `${workspaceHref}/change-requests`;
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
