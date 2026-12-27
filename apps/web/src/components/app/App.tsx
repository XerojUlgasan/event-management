import { useCallback, useEffect, useRef, useState } from "react";
import { Brand, NotificationProvider } from "@event-management/ui";

import { getPublicOrganizerCatalog } from "../../lib/data/catalog/public-discovery";
import {
  subscribeSignedOutElsewhere,
  type Profile,
} from "../../lib/data/auth/session";
import { AuthProvider, useAuth } from "../../lib/auth/AuthProvider";
import { claimGuestChatDestination } from "../../lib/services/messages/claim-guest-chat";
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
import { GuestChatRecovery } from "../auth/GuestChatRecovery";
import { CustomerDashboard } from "../workspaces/customer/CustomerDashboard";
import { CatalogNavigationProvider } from "../catalog/CatalogNavigationProvider";
import {
  adminAiSection,
  adminBookingRequestId,
  adminKey,
  allowedWorkspacePath,
  appHome,
  canUseCustomerWorkspace,
  customerTab,
  guestLoginConversationId,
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
  const guestId =
    path === LOGIN_PATH ? guestLoginConversationId(loginContinuation) : null;
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    if (path === LOGIN_PATH && (search || hash)) {
      // Keep any attempt recorded on this entry when cleaning its address.
      const state = window.history.state;

      navigateWorkspace(LOGIN_PATH, true);

      if (state?.guestChatClaim) window.history.replaceState(state, "");
    }
  }, [path, search, hash]);

  useEffect(() => {
    if (status !== "signed-in" || !profile) return;

    if (path === LOGIN_PATH) {
      if (guestId) return;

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
  }, [
    status,
    profile,
    path,
    guestId,
    loginContinuation,
    workspaceMode,
    search,
    hash,
  ]);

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

  if (guestId) {
    return (
      <GuestChatLogin
        key={JSON.stringify([guestId, profile.id])}
        conversationId={guestId}
        profile={profile}
        brandName={brandName}
        signOut={signOut}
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
          aiSection={adminAiSection(path) ?? "knowledge"}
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

function GuestChatLogin({
  conversationId,
  profile,
  brandName,
  signOut,
}: {
  conversationId: string;
  profile: Profile;
  brandName: string;
  signOut: () => Promise<void>;
}) {
  const eligible = canUseCustomerWorkspace(profile);
  const attemptKey = JSON.stringify([conversationId, profile.id]);
  const active = useRef(false);
  const started = useRef(false);
  const working = useRef(false);
  const [busy, setBusy] = useState(false);
  const [claimFailed, setClaimFailed] = useState(false);
  const [signOutError, setSignOutError] = useState(false);

  useEffect(() => {
    active.current = true;

    return () => {
      active.current = false;
    };
  }, []);

  const claim = useCallback(async () => {
    if (working.current) return;

    working.current = true;
    setBusy(true);
    setSignOutError(false);
    window.history.replaceState(
      { ...window.history.state, guestChatClaim: attemptKey },
      "",
    );

    try {
      const destination = await claimGuestChatDestination(conversationId);

      if (active.current) {
        forgetLoginContinuation();
        window.location.replace(destination);
      }
    } catch {
      if (active.current) {
        setClaimFailed(true);
        setBusy(false);
      }

      working.current = false;
    }
  }, [attemptKey, conversationId]);

  useEffect(() => {
    if (!eligible || started.current) return;

    started.current = true;

    if (window.history.state?.guestChatClaim === attemptKey) {
      setClaimFailed(true);

      return;
    }

    void claim();
  }, [attemptKey, claim, eligible]);

  const switchAccount = async () => {
    if (working.current) return;

    working.current = true;
    setBusy(true);
    setSignOutError(false);

    try {
      await signOut();

      if (window.history.state?.guestChatClaim === attemptKey)
        window.history.replaceState(
          { ...window.history.state, guestChatClaim: null },
          "",
        );
    } catch {
      setSignOutError(true);
      setBusy(false);
      working.current = false;
    }
  };

  return (
    <main className="auth-splash">
      <Brand name={brandName} />
      {claimFailed || !eligible ? (
        <GuestChatRecovery
          busy={busy}
          signOutError={signOutError}
          onRetry={eligible ? () => void claim() : undefined}
          onContinue={() => {
            if (working.current) return;

            forgetLoginContinuation();
            window.location.replace(appHome(profile));
          }}
          onSwitchAccount={() => void switchAccount()}
        />
      ) : (
        <span role="status">Continuing your conversation…</span>
      )}
    </main>
  );
}
