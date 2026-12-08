import type { NavKey } from "./navigation-types";
import type { DemoPlan } from "../../demo/salikha/organizers";
import type { OrganizerMembership } from "../../lib/data/auth/session";
import {
  readWorkspaceMode,
  type WorkspaceMode,
} from "../../lib/navigation/workspace-mode.ts";
import {
  legacyStarterSetupPath,
  organizerInboxPath,
  organizerStartPath,
  organizerWorkspaceSegments,
  organizerWorkspacesPath,
  platformPath,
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

export function allowedWorkspacePath(profile: WorkspaceProfile, path: string) {
  if (canUseCustomerWorkspace(profile) && isCustomerWorkspacePath(path))
    return true;

  const memberships = [
    ...(profile.organizerMemberships ?? []),
    ...(profile.organizerInquiryMemberships ?? []),
  ];

  if (path === organizerInboxPath) return memberships.length > 0;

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

  const isSetup = value.split(/[?#]/, 1)[0] === organizerStartPath;

  if (!isSetup && !value.startsWith("/app/")) return null;

  try {
    const url = new URL(value, "https://clemora.invalid");

    if (url.origin !== "https://clemora.invalid") return null;

    if (isSetup)
      return profile.role === "customer" || profile.role === "admin"
        ? `${url.pathname}${url.search}${url.hash}`
        : null;

    if (!allowedWorkspacePath(profile, normalizePath(url.pathname)))
      return null;

    return (
      legacyStarterSetupPath(url.pathname, url.searchParams) ??
      `${url.pathname}${url.search}${url.hash}`
    );
  } catch {
    return null;
  }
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

export function showsWorkspaceLoginChoices(search: string) {
  const params = new URLSearchParams(search);

  return (
    !workspaceLoginMode(search) &&
    !params.has("storefront") &&
    !parseOrganizerLoginIntent(search) &&
    !hasLegacyLoginIntent(params) &&
    params.get("mode") !== "register"
  );
}

export function isStorefrontInquiryLogin(search: string) {
  const params = new URLSearchParams(search);

  return params.has("storefront") && !hasLegacyLoginIntent(params);
}

export type OrganizerLoginIntent =
  { action: "open" } | { action: "create"; plan?: DemoPlan };

export function organizerLoginHref(intent: OrganizerLoginIntent) {
  const params = new URLSearchParams({ organizer: intent.action });

  if (intent.action === "create" && intent.plan)
    params.set("plan", intent.plan);

  return `/login?${params}`;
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

export function organizerEntryPath(
  intent: OrganizerLoginIntent,
  account: boolean,
) {
  const params = new URLSearchParams();

  if (account) params.set("account", "1");

  if (intent.action === "create" && intent.plan)
    params.set("plan", intent.plan);

  const path =
    intent.action === "open" ? organizerWorkspacesPath : organizerStartPath;

  return params.size ? `${path}?${params}` : path;
}

export function loginReturnPath(
  profile: WorkspaceProfile,
  search: string,
  storefrontInquiryHref: string | null = null,
) {
  const params = new URLSearchParams(search);
  const mode = workspaceLoginMode(search);

  if (mode === "organizer" && profile.role !== "super_admin")
    return organizerWorkspacesPath;

  if (mode === "customer" && canUseCustomerWorkspace(profile))
    return customerPaths["My events"];

  if (storefrontInquiryHref && isStorefrontInquiryLogin(search))
    return storefrontInquiryHref;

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
      return organizerEntryPath(organizerIntent, true);
  }

  return workspaceReturnPath(profile, params.get("next")) ?? appHome(profile);
}

export function normalizePath(path: string) {
  if (path.length > 1 && path.endsWith("/")) return path.slice(0, -1);

  return path;
}
