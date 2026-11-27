import type { ReactNode } from "react";
import { Button, Icon, type IconName } from "@event-management/ui";
import { WorkspaceBrand } from "../../auth/WorkspaceBrand";

import {
  currentOrganizer,
  organizerPath,
} from "../../../lib/navigation/organizer";
import { adminNav } from "./navigation";
import type { NavKey } from "../../app/navigation-types";

export function AdminSidebar({
  active,
  onNavigate,
  collapsed,
  onClose,
  accountMenu,
}: {
  active: NavKey;
  onNavigate: (key: NavKey) => void;
  collapsed: boolean;
  onClose: () => void;
  accountMenu: ReactNode;
}) {
  const iconFor: Record<NavKey, IconName> = {
    AI: "spark",
    Overview: "grid",
    Bookings: "clipboard",
    Messages: "message",
    Customers: "users",
    Calendar: "calendar",
    Packages: "box",
    Services: "spark",
    Showcases: "camera",
    BusinessInformation: "info",
    Inventory: "box",
    Operations: "clipboard",
    Reports: "chart",
    Administration: "settings",
  };
  const labelFor: Partial<Record<NavKey, string>> = {
    Customers: "Customers",
    BusinessInformation: "Business information",
  };

  return (
    <aside className={`sidebar ${collapsed ? "" : "sidebar-open"}`}>
      <div className="sidebar-top">
        <WorkspaceBrand light />
        <Button
          variant="plain"
          className="sidebar-close"
          onClick={onClose}
          aria-label="Close sidebar"
        >
          <Icon name="close" />
        </Button>
      </div>
      <div className="workspace-label">Workspace</div>
      <nav className="side-nav">
        {adminNav.map((item) => (
          <Button
            variant="plain"
            key={item}
            className={active === item ? "active" : ""}
            onClick={() => {
              onNavigate(item);
              onClose();
            }}
          >
            <Icon name={iconFor[item]} />
            <span>{labelFor[item] ?? item}</span>
            {item === "Operations" && <b>3</b>}
          </Button>
        ))}
        {currentOrganizer() && (
          <a href={organizerPath("/app/branding")}>
            <Icon name="settings" />
            <span>Branding</span>
          </a>
        )}
      </nav>
      <div className="sidebar-user">{accountMenu}</div>
    </aside>
  );
}
