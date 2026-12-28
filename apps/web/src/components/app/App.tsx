import { useEffect, useRef, useState } from "react";
import { Brand, NotificationProvider } from "@event-management/ui";

import { getPublicOrganizerCatalog } from "../../lib/data/catalog/public-discovery";
import { subscribeSignedOutElsewhere } from "../../lib/data/auth/session";
import { AuthProvider, useAuth } from "../../lib/auth/AuthProvider";
import {
  interceptWorkspaceLink,
  navigateWorkspace,
  useWorkspaceLocation,
} from "../../lib/navigation/workspace-navigation";
import {
  LOGIN_PATH,
  forgetLoginContinuation,
  initializeLoginContinuation,
  rememberLoginContinuation,
} from "../../lib/navigation/login-continuation";
import type { WorkspaceMode } from "../../lib/navigation/workspace-mode";
import { AdminShell } from "../workspaces/admin/AdminShell";
import { AuthPage } from "../auth/AuthPage";
import { CustomerDashboard } from "../workspaces/customer/CustomerDashboard";
import { CatalogNavigationProvider } from "../catalog/CatalogNavigationProvider";
import {
  adminBookingRequestId,
  adminKey,
  allowedWorkspacePath,
  appHome,
  canUseCustomerWorkspace,
  customerTab,
  isCustomerWorkspacePath,
  isSystemAdmin,
  loginReturnPath,
  loginDestinationLabel,
  loginDestinationWorkspace,
  normalizePath,
} from "./routes";
import {
  defaultWorkspaceTitle,
  workspaceStorefrontSlug,
} from "../auth/workspace-title";

export default function App({
  initialPath,
  initialSearch,
  initialBrandName,
  initialLoginContinuation,
}: {
  initialPath: string;
  initialSearch: string;
  initialBrandName: string;
  initialLoginContinuation?: string | null;
}) {
  const location = useWorkspaceLocation(`${initialPath}${initialSearch}`);
  const previousPath = useRef(location.path);
  const initialStorefrontSlug = workspaceStorefrontSlug(
    initialPath,
    initialSearch,
  );
  const storefrontSlug = workspaceStorefrontSlug(
    location.path,
    location.search,
  );
  const [storefrontBrand, setStorefrontBrand] = useState<{
    slug: string;
    name: string;
  } | null>(null);
  const brandName =
    storefrontSlug === initialStorefrontSlug
      ? initialBrandName
      : storefrontBrand && storefrontBrand.slug === storefrontSlug
        ? storefrontBrand.name
        : defaultWorkspaceTitle;

  useEffect(() => {
    if (!storefrontSlug || storefrontSlug === initialStorefrontSlug) return;

    let active = true;
    void getPublicOrganizerCatalog(storefrontSlug)
      .then((catalog) => {
        if (active && catalog?.organizer.name)
          setStorefrontBrand({
            slug: storefrontSlug,
            name: catalog.organizer.name,
          });
      })
      .catch(() => {
        // Use the platform name if the storefront cannot be loaded.
      });

    return () => {
      active = false;
    };
  }, [initialStorefrontSlug, storefrontSlug]);

  useEffect(() => {
    document.addEventListener("click", interceptWorkspaceLink);

    return () => document.removeEventListener("click", interceptWorkspaceLink);
  }, []);
  useEffect(() => {
    if (previousPath.current === location.path) return;

    previousPath.current = location.path;

    if (location.hash) {
      try {
        document
          .getElementById(decodeURIComponent(location.hash.slice(1)))
          ?.scrollIntoView();
      } catch {
        /* Invalid fragments retain their URL. */
      }

      return;
    }

    window.scrollTo(0, 0);
    const heading =
      document.querySelector<HTMLElement>("main h1, main [role='heading']") ??
      document.querySelector<HTMLElement>("main");

    if (heading) {
      const previous = heading.getAttribute("tabindex");
      heading.setAttribute("tabindex", "-1");
      heading.focus({ preventScroll: true });

      if (previous === null) heading.removeAttribute("tabindex");
      else heading.setAttribute("tabindex", previous);
    }
  }, [location.path, location.hash]);

  const [loginContinuation] = useState(() =>
    initializeLoginContinuation(
      initialLoginContinuation,
      normalizePath(initialPath) === LOGIN_PATH ? window.location.hash : "",
    ),
  );

  return (
    <NotificationProvider>
      <AuthProvider>
        <Workspace
          pathname={location.path}
          search={location.search}
          hash={location.hash}
          brandName={brandName}
          loginContinuation={loginContinuation}
        />
      </AuthProvider>
    </NotificationProvider>
  );
}

function Workspace({
  pathname,
  search,
  hash,
  brandName,
  loginContinuation: rememberedDestination,
}: {
  pathname: string;
  search: string;
  hash: string;
  brandName: string;
  loginContinuation?: string | null;
}) {
  const { status, profile, signOut } = useAuth();
  const path = normalizePath(pathname);
  const destinationWorkspace = loginDestinationWorkspace(rememberedDestination);
  const [workspaceMode, setWorkspaceMode] =
    useState<WorkspaceMode>(destinationWorkspace);
  // Choosing the other workspace opens its default page instead.
  const loginContinuation =
    workspaceMode === destinationWorkspace ? rememberedDestination : null;
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    if (path === LOGIN_PATH && (search || hash)) {
      navigateWorkspace(LOGIN_PATH, true);
    }
  }, [path, search, hash]);

  useEffect(() => {
    if (status !== "signed-in" || !profile) return;

    if (path === LOGIN_PATH) {
      const returnPath = loginReturnPath(
        profile,
        loginContinuation ?? "",
        null,
        "",
        workspaceMode,
      );

      forgetLoginContinuation();
      window.location.replace(returnPath);

      return;
    }

    const home = appHome(profile);

    if (path === "/app") navigateWorkspace(`${home}${search}${hash}`, true);
    else if (!allowedWorkspacePath(profile, path))
      navigateWorkspace(home, true);
  }, [status, profile, path, loginContinuation, workspaceMode, search, hash]);

  useEffect(() => {
    if (path === LOGIN_PATH) return;

    return subscribeSignedOutElsewhere(() => {
      setSigningOut(true);
      window.location.replace(LOGIN_PATH);
    });
  }, [path]);

  const handleSignOut = async () => {
    // Auth reports signed-out before signOut() resolves.
    setSigningOut(true);

    try {
      await signOut();
      window.location.assign(LOGIN_PATH);
    } catch {
      // Keep the current account visible until the API confirms logout.
      setSigningOut(false);
    }
  };

  if (status === "loading") {
    return (
      <div className="auth-splash">
        <Brand />
        <span>Loading your workspace…</span>
      </div>
    );
  }

  if (status !== "signed-in" || !profile) {
    if (path !== LOGIN_PATH) {
      // A page left by signing out is not somewhere to resume.
      if (!signingOut) rememberLoginContinuation(`${pathname}${search}${hash}`);

      window.location.replace(LOGIN_PATH);

      return (
        <div className="auth-splash">
          <Brand />
          <span>Loading your workspace…</span>
        </div>
      );
    }

    return (
      <AuthPage
        brandName={brandName}
        destinationLabel={
          loginContinuation
            ? loginDestinationLabel(loginContinuation)
            : undefined
        }
        workspaceMode={workspaceMode}
        onWorkspaceChange={setWorkspaceMode}
        onBack={() => {
          forgetLoginContinuation();
          window.location.assign("/");
        }}
      />
    );
  }

  if (
    path === LOGIN_PATH ||
    path === "/app" ||
    !allowedWorkspacePath(profile, path)
  ) {
    return (
      <div className="auth-splash">
        <Brand />
        <span>Loading your workspace…</span>
      </div>
    );
  }

  if (isSystemAdmin(profile) && !canUseCustomerWorkspace(profile)) {
    const active = adminKey(path);

    return active ? (
      <CatalogNavigationProvider
        key={`${profile.id}:${profile.role}`}
        route={`${path}${search}`}
      >
        <AdminShell
          profile={profile}
          search={search}
          active={active}
          bookingRequestId={adminBookingRequestId(path) ?? undefined}
          onSignOut={handleSignOut}
        />
      </CatalogNavigationProvider>
    ) : null;
  }

  if (!isCustomerWorkspacePath(path)) return null;

  return (
    <CatalogNavigationProvider
      key={`${profile.id}:${profile.role}`}
      route={`${path}${search}`}
      publicDetailLayout={customerTab(path) === "Catalogs"}
    >
      <CustomerDashboard
        path={path}
        search={search}
        onPublic={() => {
          window.location.assign("/");
        }}
        profileId={profile.id}
        hasOrganizerWorkspace={Boolean(
          profile.organizerMemberships.length ||
          profile.organizerInquiryMemberships?.length,
        )}
        userName={profile.displayName ?? profile.email}
        userEmail={profile.email}
        onSignOut={handleSignOut}
      />
    </CatalogNavigationProvider>
  );
}
