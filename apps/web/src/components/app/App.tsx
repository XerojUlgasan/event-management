import { useEffect, useRef, useState } from "react";
import { Brand, Button, NotificationProvider } from "@event-management/ui";

import { getPublicOrganizerCatalog } from "../../lib/data/catalog/public-discovery";
import { claimGuestChat } from "../../lib/data/messages/guest";
import { AuthProvider, useAuth } from "../../lib/auth/AuthProvider";
import {
  customerConversationPath,
  interceptWorkspaceLink,
  navigateWorkspace,
  storefrontCustomerPath,
  useWorkspaceLocation,
} from "../../lib/navigation/workspace-navigation";
import {
  hasStorefrontInquiryDraft,
  parseStorefrontIntent,
  storefrontResumeHref,
} from "../../lib/services/salikha/storefront-intent";
import { AdminShell } from "../workspaces/admin/AdminShell";
import { AuthPage } from "../auth/AuthPage";
import { CustomerDashboard } from "../workspaces/customer/CustomerDashboard";
import { CatalogNavigationProvider } from "../catalog/CatalogNavigationProvider";
import {
  adminAiSection,
  adminBookingRequestId,
  adminKey,
  allowedWorkspacePath,
  appHome,
  canUseCustomerWorkspace,
  customerPaths,
  customerTab,
  isCustomerWorkspacePath,
  isStorefrontInquiryLogin,
  isSystemAdmin,
  loginReturnPath,
  normalizePath,
  parseOrganizerLoginIntent,
  showsWorkspaceLoginToggle,
  workspaceLoginMode,
} from "./routes";
import {
  defaultWorkspaceTitle,
  workspaceStorefrontSlug,
} from "../auth/workspace-title";

export default function App({
  initialPath,
  initialSearch,
  initialTitle,
}: {
  initialPath: string;
  initialSearch: string;
  initialTitle: string;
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
      ? initialTitle
      : storefrontBrand && storefrontBrand.slug === storefrontSlug
        ? storefrontBrand.name
        : defaultWorkspaceTitle;

  useEffect(() => {
    document.title = brandName;
  }, [brandName]);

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
        // Keep the platform title if the storefront cannot be loaded.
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

  return (
    <NotificationProvider>
      <AuthProvider>
        <Workspace
          path={normalizePath(location.path)}
          search={location.search}
          hash={location.hash}
          brandName={brandName}
        />
      </AuthProvider>
    </NotificationProvider>
  );
}

function Workspace({
  path,
  search,
  hash,
  brandName,
}: {
  path: string;
  search: string;
  hash: string;
  brandName: string;
}) {
  const { status, profile, signOut } = useAuth();
  const guestId =
    path === "/login" ? new URLSearchParams(search).get("guest") : null;
  const storefrontLogin = path === "/login" && isStorefrontInquiryLogin(search);
  const storefrontIntent = storefrontLogin
    ? parseStorefrontIntent(search)
    : null;
  const storefrontDashboardHref = storefrontIntent
    ? storefrontCustomerPath(customerPaths.Home, storefrontIntent.organizerSlug)
    : null;
  const storefrontInquiryHref = storefrontIntent
    ? storefrontResumeHref(storefrontIntent)
    : null;
  const organizerIntent =
    path === "/login" ? parseOrganizerLoginIntent(search) : null;
  let publicReturnHref = "/";

  if (storefrontLogin)
    publicReturnHref = storefrontInquiryHref ?? "/organizers";

  if (organizerIntent) publicReturnHref = "/for-organizers";

  const [claimAttempt, setClaimAttempt] = useState(0);
  const [claimError, setClaimError] = useState("");
  const mode =
    new URLSearchParams(search).get("mode") === "register"
      ? "register"
      : "signin";

  useEffect(() => {
    if (status !== "signed-in" || !profile) return;

    if (path === "/login" && guestId) {
      if (!canUseCustomerWorkspace(profile)) {
        setClaimError(
          "This conversation can only be continued with a customer account. You are signed in as an administrator.",
        );

        return;
      }

      let active = true;
      setClaimError("");
      void claimGuestChat(guestId)
        .then(({ conversationId, organizerSlug }) => {
          if (active)
            window.location.replace(
              storefrontCustomerPath(
                customerConversationPath(conversationId),
                organizerSlug,
              ),
            );
        })
        .catch(() => {
          if (active)
            setClaimError(
              "You are signed in, but we could not attach this conversation. Retry, or continue to your workspace.",
            );
        });

      return () => {
        active = false;
      };
    }

    if (path === "/login") {
      let storefrontReturnHref = canUseCustomerWorkspace(profile)
        ? storefrontDashboardHref
        : null;

      if (storefrontIntent && hasStorefrontInquiryDraft(storefrontIntent))
        storefrontReturnHref = storefrontInquiryHref;

      window.location.replace(
        loginReturnPath(profile, search, storefrontReturnHref),
      );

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
    search,
    hash,
    guestId,
    claimAttempt,
    storefrontInquiryHref,
    storefrontDashboardHref,
  ]);

  const handleSignOut = async () => {
    try {
      await signOut();
      window.location.assign("/login");
    } catch {
      // Keep the current account visible until the API confirms logout.
    }
  };

  if (status === "loading" && !storefrontInquiryHref && !organizerIntent) {
    return (
      <div className="auth-splash">
        <Brand name={brandName} />
        <span>Loading your workspace…</span>
      </div>
    );
  }

  if (status !== "signed-in" || !profile) {
    if (path !== "/login") {
      const next = `${path}${search}${hash}`;
      window.location.replace(`/login?next=${encodeURIComponent(next)}`);

      return (
        <div className="auth-splash">
          <Brand name={brandName} />
          <span>Loading your workspace…</span>
        </div>
      );
    }

    return (
      <AuthPage
        brandName={brandName}
        initialMode={mode}
        workspaceMode={
          showsWorkspaceLoginToggle(search)
            ? (workspaceLoginMode(search) ?? "customer")
            : undefined
        }
        onWorkspaceChange={(workspace) => {
          const params = new URLSearchParams(search);
          params.set("workspace", workspace);
          navigateWorkspace(`/login?${params}`, true);
        }}
        storefrontInquiry={
          storefrontLogin ? { href: storefrontInquiryHref } : undefined
        }
        organizerIntent={organizerIntent ?? undefined}
        onBack={() => {
          window.location.assign(publicReturnHref);
        }}
      />
    );
  }

  if (path === "/login" && guestId) {
    return (
      <main className="auth-splash">
        <Brand name={brandName} />
        <span>{claimError || "Continuing your conversation…"}</span>
        {claimError && (
          <>
            <Button onClick={() => setClaimAttempt((value) => value + 1)}>
              Retry
            </Button>
            <Button
              variant="secondary"
              onClick={() => window.location.assign(appHome(profile))}
            >
              Continue to workspace
            </Button>
            <Button
              variant="link"
              onClick={() => {
                void signOut()
                  .then(() => window.location.assign(`/login${search}`))
                  .catch(() => {});
              }}
            >
              Sign in with another account
            </Button>
          </>
        )}
      </main>
    );
  }

  if (
    path === "/login" ||
    path === "/app" ||
    !allowedWorkspacePath(profile, path)
  ) {
    return (
      <div className="auth-splash">
        <Brand name={brandName} />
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
        brandName={brandName}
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
