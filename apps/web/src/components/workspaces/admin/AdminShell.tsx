import { navigateWorkspace } from "../../../lib/navigation/workspace-navigation";
import { organizerInboxPath } from "../../../lib/navigation/salikha-routes";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ActionLink,
  Button,
  Avatar,
  Icon,
  WorkspaceLayout,
} from "@event-management/ui";

import type { NavKey } from "../../app/navigation-types";
import type { AdminAiSection } from "../../app/routes";
import {
  firstName,
  initialsFromName,
} from "../../../lib/utils/formatting/name";
import { AiPage } from "./ai/AiPage";
import { BookingsPage } from "./booking-requests/BookingsPage";
import { CalendarPage } from "./calendar/CalendarPage";
import { GenericPage } from "./navigation/GenericPage";
import { InventoryPage } from "./inventory/InventoryPage";
import { MessagesPage } from "./messages/MessagesPage";
import { OperationsPage } from "./operations/OperationsPage";
import { OverviewPage } from "./overview/OverviewPage";
import { PackagesPage } from "./catalog/PackagesPage";
import { ServicesPage } from "./catalog/ServicesPage";
import { ShowcasesPage } from "./showcases/ShowcasesPage";
import { ReportsPage } from "./reports/ReportsPage";
import { CustomersPage } from "./users/CustomersPage";
import { BusinessInformationPage } from "./business-information/BusinessInformationPage";
import { AdminSidebar } from "./AdminSidebar";
import { adminDemoPages } from "./navigation";
import { AccountSettings } from "../../auth/AccountSettings";
import { NotificationBell } from "../../notifications/NotificationBell";
import { adminPaths } from "../../app/routes";

function AccountMenu({
  name,
  sidebar = false,
  onSettings,
  onSignOut,
}: {
  name: string;
  sidebar?: boolean;
  onSettings: () => void;
  onSignOut: () => void;
}) {
  const [open, setOpen] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;

    const dismiss = (event: PointerEvent) => {
      if (!container.current?.contains(event.target as Node)) setOpen(false);
    };

    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        trigger.current?.focus();
      }
    };

    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape);

    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  return (
    <div
      className={`account-menu-wrap ${sidebar ? "account-menu-sidebar" : ""}`}
      ref={container}
    >
      <Button
        variant="plain"
        type="button"
        ref={trigger}
        className="account-menu-trigger"
        aria-label={`Account menu for ${name}`}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <Avatar initials={initialsFromName(name)} />
        {sidebar && <span>{name}</span>}
      </Button>
      {open && (
        <div className="account-menu">
          <Button
            variant="plain"
            type="button"
            onClick={() => {
              setOpen(false);
              onSettings();
            }}
          >
            Account settings
          </Button>
          <Button
            variant="plain"
            type="button"
            onClick={() => {
              setOpen(false);
              onSignOut();
            }}
          >
            Sign out
          </Button>
        </div>
      )}
    </div>
  );
}

export function AdminShell({
  profile,
  onSignOut,
  active,
  aiSection = "knowledge",
  bookingRequestId,
  search,
}: {
  profile: { id: string; displayName: string | null; email: string };
  onSignOut: () => void;
  active: NavKey;
  aiSection?: AdminAiSection;
  bookingRequestId?: string;
  search: string;
}) {
  const name = profile.displayName ?? profile.email;
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const sidebarTrigger = useRef<HTMLButtonElement>(null);

  const closeSidebar = () => {
    setSidebarOpen(false);
    sidebarTrigger.current?.focus();
  };

  useEffect(() => {
    if (!sidebarOpen) return;

    document
      .querySelector<HTMLButtonElement>("#admin-workspace-nav .sidebar-close")
      ?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeSidebar();
    };

    document.addEventListener("keydown", onKeyDown);

    return () => document.removeEventListener("keydown", onKeyDown);
  }, [sidebarOpen]);
  const [businessInformationVisited, setBusinessInformationVisited] = useState(
    active === "BusinessInformation",
  );

  useEffect(() => {
    if (active === "BusinessInformation") setBusinessInformationVisited(true);
  }, [active]);

  const go = (key: NavKey) => {
    navigateWorkspace(adminPaths[key]);
  };

  const body = useMemo(() => {
    if (active === "AI") return <AiPage section={aiSection} />;

    if (active === "Overview")
      return <OverviewPage firstName={firstName(name)} onNavigate={go} />;

    if (active === "Bookings")
      return <BookingsPage bookingRequestId={bookingRequestId} />;

    if (active === "Messages")
      return (
        <MessagesPage
          requestedConversation={new URLSearchParams(search).get(
            "conversation",
          )}
        />
      );

    if (active === "Customers") return <CustomersPage />;

    if (active === "Calendar") return <CalendarPage />;

    if (active === "Packages") return <PackagesPage />;

    if (active === "Services") return <ServicesPage />;

    if (active === "Showcases") return <ShowcasesPage />;

    if (active === "BusinessInformation") return null;

    if (active === "Inventory") return <InventoryPage />;

    if (active === "Operations") return <OperationsPage />;

    if (active === "Reports") return <ReportsPage />;

    if (active === "Administration")
      return <AccountSettings name={name} email={profile.email} />;

    return <GenericPage page={active} />;
  }, [active, aiSection, name, profile.email, bookingRequestId, search]);

  return (
    <WorkspaceLayout
      sidebar={
        <>
          <AdminSidebar
            active={active}
            onNavigate={go}
            collapsed={!sidebarOpen}
            onClose={closeSidebar}
            accountMenu={
              <AccountMenu
                name={name}
                sidebar
                onSettings={() => {
                  go("Administration");
                  setSidebarOpen(false);
                }}
                onSignOut={onSignOut}
              />
            }
          />
          {sidebarOpen && (
            <Button
              variant="plain"
              className="sidebar-scrim"
              onClick={closeSidebar}
              aria-label="Close sidebar"
            ></Button>
          )}
        </>
      }
      header={
        <header className="app-header">
          <div className="app-header-leading">
            <Button
              ref={sidebarTrigger}
              variant="plain"
              className="icon-button app-menu"
              aria-label="Open sidebar"
              aria-expanded={sidebarOpen}
              aria-controls="admin-workspace-nav"
              onClick={() => setSidebarOpen(true)}
            >
              <Icon name="menu" />
            </Button>
            {active === "Messages" && (
              <h1 className="app-header-title">Messages</h1>
            )}
          </div>
          <div className="app-header-actions">
            {(active === "Messages" || active === "Overview") && (
              <ActionLink href={organizerInboxPath}>Organizer inbox</ActionLink>
            )}
            <NotificationBell key={profile.id} profileId={profile.id} />
            <AccountMenu
              name={name}
              onSettings={() => go("Administration")}
              onSignOut={onSignOut}
            />
          </div>
        </header>
      }
    >
      {adminDemoPages.has(active) && (
        <p className="demo-note" role="note">
          Demo preview · Changes on this screen are not submitted.
        </p>
      )}
      {body}
      <div hidden={active !== "BusinessInformation"}>
        {businessInformationVisited && <BusinessInformationPage />}
      </div>
    </WorkspaceLayout>
  );
}
