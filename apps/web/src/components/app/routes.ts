import type { NavKey } from "./navigation-types";
import type { DemoPlan } from "../../demo/salikha/organizers";
import type { OrganizerMembership } from "../../lib/data/auth/session";
import { LOGIN_PATH } from "../../lib/navigation/login-continuation.ts";
import {
  readWorkspaceMode,
  type WorkspaceMode,
} from "../../lib/navigation/workspace-mode.ts";
import {
  legacyOrganizerStartPath,
  legacyStarterSetupPath,
  organizerBillingHref,
  organizerInboxPath,
  organizerSetupHref,
  organizerSetupDialogHref,
  organizerSetupLocation,
  organizerWorkspaceSegments,
  organizerWorkspacesPath,
  platformPath,
  starterSetupPath,
} from "../../lib/navigation/salikha-routes.ts";

type WorkspaceProfile = {
  id?: string;
  role: string;
  organizerMemberships?: OrganizerMembership[];
  organizerInquiryMemberships?: OrganizerMembership[];
};

export const adminAiPaths = {
  agent: "/app/ai/agent",
  knowledge: "/app/ai/knowledge",
  documents: "/app/ai/documents",
} as const;

export type AdminAiSection = keyof typeof adminAiPaths;

export function adminAiSection(path: string): AdminAiSection | null {
  const normalized = normalizePath(path);

  const found = (
    Object.entries(adminAiPaths) as [AdminAiSection, string][]
  ).find(([, href]) => href === normalized);

  return found?.[0] ?? null;
}

export const adminPaths: Record<NavKey, string> = {
  AI: adminAiPaths.knowledge,
  Overview: "/app/overview",
  Bookings: "/app/bookings",
  Messages: "/app/messages",
  Customers: "/app/users",
  Calendar: "/app/calendar",
  Packages: "/app/packages",
  Services: "/app/services",
  Showcases: "/app/showcases",
  BusinessInformation: "/app/business-information",
  Inventory: "/app/inventory",
  Operations: "/app/operations",
  Reports: "/app/reports",
  Administration: "/app/settings",
};

export type CustomerTab =
  "Home" | "My events" | "Catalogs" | "Messages" | "Profile";

export const customerPaths: Record<CustomerTab, string> = {
  Home: "/app/home",
  "My events": "/app/events",
  Catalogs: "/app/catalogs",
  Messages: "/app/messages",
  Profile: "/app/settings",
};

export function adminKey(path: string) {
  if (adminBookingRequestId(path)) return "Bookings";

  if (adminAiSection(path)) return "AI";

  const found = (Object.entries(adminPaths) as [NavKey, string][]).find(
    ([, href]) => href === path,
  );

  return found?.[0] ?? null;
}

export function adminBookingRequestPath(id: string) {
  return `${adminPaths.Bookings}/${encodeURIComponent(id)}`;
}

export function adminBookingRequestId(path: string) {
  const match = /^\/app\/bookings\/([A-Za-z0-9_-]+)$/.exec(normalizePath(path));

  return match?.[1] ?? null;
}

export function customerTab(path: string): CustomerTab {
  if (path === "/app/packages") return "Catalogs";

  const found = (Object.entries(customerPaths) as [CustomerTab, string][]).find(
    ([, href]) => href === path,
  );

  return found?.[0] ?? "Home";
}

export function isSystemAdmin(profile: { role: string }) {
  return profile.role === "admin";
}

export function canUseCustomerWorkspace(profile: WorkspaceProfile) {
  return (
    profile.role === "customer" ||
    (profile.role === "admin" && Boolean(profile.organizerMemberships?.length))
  );
}

export function isCustomerWorkspacePath(path: string) {
  return (
    path === "/app/packages" ||
    (Object.values(customerPaths) as string[]).includes(path)
  );
}

export function appHome(profile: WorkspaceProfile) {
  if (profile.role === "super_admin") return platformPath;

  if (profile.organizerMemberships?.length) {
    const preference = readWorkspaceMode(profile.id);

    if (
      preference === "organizer" ||
      (preference === null && profile.role === "admin")
    )
      return organizerWorkspacesPath;

    return "/app/home";
  }

  if (
    profile.organizerInquiryMemberships?.length &&
    readWorkspaceMode(profile.id) === "organizer"
  )
    return organizerWorkspacesPath;

  return profile.role === "customer" ? "/app/home" : "/app/overview";
}

export function allowedWorkspacePath(
  profile: WorkspaceProfile,
  path: string,
  requestedOrganizer?: string | null,
) {
  if (canUseCustomerWorkspace(profile) && isCustomerWorkspacePath(path))
    return true;

  const memberships = [
    ...(profile.organizerMemberships ?? []),
    ...(profile.organizerInquiryMemberships ?? []),
  ];

  if (path === organizerInboxPath)
    return memberships.some(
      ({ id, slug }) =>
        !requestedOrganizer ||
        id === requestedOrganizer ||
        slug === requestedOrganizer,
    );

  if (path === organizerWorkspacesPath) return profile.role !== "super_admin";

  if (memberships.length) {
    if (path.startsWith(`${organizerWorkspacesPath}/`)) {
      const [id, section] = organizerWorkspaceSegments(path);

      const membership = memberships.find((item) => item.id === id);

      return (
        !!membership &&
        (membership.role !== "customer" ||
          section === undefined ||
          section === "bookings" ||
          section === "messages")
      );
    }

    if (profile.organizerMemberships?.length && profile.role !== "super_admin")
      return false;
  }

  if (profile.role === "super_admin")
    return path === platformPath || path.startsWith(`${platformPath}/`);

  return isSystemAdmin(profile) && adminKey(path) !== null;
}

// Login return paths remain local and must belong to the signed-in role.
export function workspaceReturnPath(
  profile: WorkspaceProfile,
  value: string | null,
) {
  if (!value || value.includes("\\")) return null;

  const isLegacySetup = value.split(/[?#]/, 1)[0] === legacyOrganizerStartPath;

  if (!isLegacySetup && !value.startsWith("/app/")) return null;

  try {
    const url = new URL(value, "https://clemora.invalid");

    if (url.origin !== "https://clemora.invalid") return null;

    if (isLegacySetup)
      return profile.role === "customer" || profile.role === "admin"
        ? organizerSetupDialogHref(organizerSetupLocation(url.searchParams))
        : null;

    if (
      !allowedWorkspacePath(
        profile,
        normalizePath(url.pathname),
        url.searchParams.get("organizer"),
      )
    )
      return null;

    return (
      legacyStarterSetupPath(url.pathname, url.searchParams) ??
      `${url.pathname}${url.search}${url.hash}`
    );
  } catch {
    return null;
  }
}

export const starterLoginHref = LOGIN_PATH;

// Stored for a Starter link opened without its dialog; never an address.
export const starterLoginDestination = `${LOGIN_PATH}?starter=1`;

export function guestLoginDestination(conversationId: string) {
  return `${LOGIN_PATH}?guest=${encodeURIComponent(conversationId)}`;
}

export function guestLoginConversationId(
  destination: string | null | undefined,
) {
  if (!destination?.startsWith(`${LOGIN_PATH}?`)) return null;

  const { searchParams } = new URL(destination, "https://clemora.invalid");

  return searchParams.size === 1 ? searchParams.get("guest") || null : null;
}

function isStarterLogin(params: URLSearchParams) {
  return params.size === 1 && params.get("starter") === "1";
}

export function starterEntryPath(profile: WorkspaceProfile) {
  if (profile.role === "super_admin") return platformPath;

  const organizer = profile.organizerMemberships?.[0];

  if (organizer?.setupRequired) return organizerSetupHref(organizer.id);

  return organizer ? organizerBillingHref(organizer.id) : starterSetupPath;
}

function hasLegacyLoginIntent(params: URLSearchParams) {
  return (
    !!params.get("guest") ||
    !!params.get("book") ||
    params.get("booking") === "resume" ||
    !!params.get("next")
  );
}

export function workspaceLoginMode(search: string): WorkspaceMode | null {
  const params = new URLSearchParams(search);
  const modes = params.getAll("workspace");

  if (
    modes.length !== 1 ||
    params.has("storefront") ||
    params.has("organizer") ||
    hasLegacyLoginIntent(params)
  )
    return null;

  const [mode] = modes;

  return mode === "customer" || mode === "organizer" ? mode : null;
}

export function showsWorkspaceLoginToggle(search: string) {
  const params = new URLSearchParams(search);

  return (
    !params.has("storefront") &&
    !params.has("organizer") &&
    !isStarterLogin(params) &&
    !hasLegacyLoginIntent(params)
  );
}

export function isStorefrontInquiryLogin(search: string) {
  const params = new URLSearchParams(search);

  return params.has("storefront") && !hasLegacyLoginIntent(params);
}

export type OrganizerLoginIntent =
  { action: "open" } | { action: "create"; plan?: DemoPlan };

export function organizerLoginHref(intent: OrganizerLoginIntent) {
  void intent;

  return LOGIN_PATH;
}

export function parseOrganizerLoginIntent(
  search: string,
): OrganizerLoginIntent | null {
  const params = new URLSearchParams(search);
  const actions = params.getAll("organizer");
  const plans = params.getAll("plan");

  if (
    actions.length !== 1 ||
    params.has("storefront") ||
    hasLegacyLoginIntent(params)
  )
    return null;

  if (actions[0] === "open" && !plans.length) return { action: "open" };

  if (actions[0] !== "create" || plans.length > 1) return null;

  const plan = plans[0];

  if (!plans.length) return { action: "create" };

  return plan === "starter" || plan === "studio"
    ? { action: "create", plan }
    : null;
}

export function organizerEntryPath(intent: OrganizerLoginIntent) {
  return intent.action === "open"
    ? organizerWorkspacesPath
    : organizerSetupDialogHref({ preferredPlan: intent.plan });
}

export function loginReturnPath(
  profile: WorkspaceProfile,
  search: string,
  storefrontReturnHref: string | null = null,
  inheritedHash = "",
  workspace?: WorkspaceMode,
) {
  if (search.startsWith("/")) {
    if (
      search.startsWith(`${LOGIN_PATH}?`) &&
      isStarterLogin(new URL(search, "https://clemora.invalid").searchParams)
    )
      return starterEntryPath(profile);

    return workspaceReturnPath(profile, search) ?? appHome(profile);
  }

  if (workspace) {
    if (workspace === "organizer" && profile.role !== "super_admin")
      return organizerWorkspacesPath;

    if (workspace === "customer" && canUseCustomerWorkspace(profile))
      return customerPaths["My events"];
  }

  const params = new URLSearchParams(search);
  const mode = workspaceLoginMode(search);

  if (isStarterLogin(params)) return starterEntryPath(profile);

  if (mode === "organizer" && profile.role !== "super_admin")
    return organizerWorkspacesPath;

  if (showsWorkspaceLoginToggle(search) && canUseCustomerWorkspace(profile))
    return customerPaths["My events"];

  if (storefrontReturnHref && isStorefrontInquiryLogin(search))
    return storefrontReturnHref;

  if (canUseCustomerWorkspace(profile)) {
    const book = params.get("book");
    const resume = params.get("booking") === "resume";

    if (book || resume) {
      const next = new URLSearchParams();

      if (book) next.set("book", book);

      if (resume) next.set("booking", "resume");

      return `/app/home?${next}`;
    }

    const organizerIntent = parseOrganizerLoginIntent(search);

    if (
      organizerIntent?.action === "open" &&
      (profile.organizerMemberships?.length ||
        profile.organizerInquiryMemberships?.length)
    )
      return organizerWorkspacesPath;

    if (organizerIntent && profile.role === "customer")
      return organizerEntryPath(organizerIntent);
  }

  let next = params.get("next");

  if (next && !next.includes("#") && inheritedHash.startsWith("#"))
    next += inheritedHash;

  return workspaceReturnPath(profile, next) ?? appHome(profile);
}

// The side of the Customer/Organizer choice that matches a destination.
export function loginDestinationWorkspace(
  destination?: string | null,
): WorkspaceMode {
  const url = new URL(destination ?? "", "https://clemora.invalid");
  const path = normalizePath(url.pathname);

  return path === organizerWorkspacesPath ||
    path.startsWith(`${organizerWorkspacesPath}/`) ||
    (path === LOGIN_PATH && isStarterLogin(url.searchParams))
    ? "organizer"
    : "customer";
}

export function loginDestinationLabel(destination: string): string {
  const fallback = "your requested page";

  try {
    if (
      !destination.startsWith("/") ||
      destination.startsWith("//") ||
      destination.includes("\\")
    )
      return fallback;

    const url = new URL(destination, "https://clemora.invalid");

    if (url.origin !== "https://clemora.invalid") return fallback;

    if (url.pathname === LOGIN_PATH) {
      if (isStarterLogin(url.searchParams)) return "your organizer workspace";

      if (guestLoginConversationId(destination)) return "your conversation";

      return fallback;
    }

    const path = normalizePath(url.pathname);

    if (path === customerPaths.Home) return "Home";

    if (
      path === adminPaths.Bookings ||
      path.startsWith(`${adminPaths.Bookings}/`)
    )
      return "Bookings";

    if (path === customerPaths["My events"]) return "My Events";

    if (
      path === customerPaths.Messages ||
      path === organizerInboxPath ||
      /^\/app\/organizers\/[^/]+\/messages$/.test(path)
    )
      return "Messages";

    if (
      path === organizerWorkspacesPath ||
      path.startsWith(`${organizerWorkspacesPath}/`)
    )
      return "your organizer workspace";

    if (path === platformPath || path.startsWith(`${platformPath}/`))
      return "the platform workspace";
  } catch {
    return fallback;
  }

  return fallback;
}

export function normalizePath(path: string) {
  if (path.length > 1 && path.endsWith("/")) return path.slice(0, -1);

  return path;
}
