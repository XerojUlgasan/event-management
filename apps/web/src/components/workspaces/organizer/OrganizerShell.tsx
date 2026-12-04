import {
  ActionLink,
  NotificationProvider,
  PageHeader,
  Panel,
} from "@event-management/ui";
import { organizerWorkspaceHref } from "../../../lib/navigation/salikha-routes";
import type { OrganizerMembership } from "../../../lib/data/auth/session";
import type { DemoNavItem } from "../../salikha/DemoWorkspaceShell";
import { WorkspaceSessionShell } from "../../salikha/WorkspaceSessionShell";
import { OrganizerCatalogWorkspace } from "./catalog/OrganizerCatalogWorkspace";
import { OrganizerBilling } from "./billing/OrganizerBilling";
import { OrganizerOperations } from "./operations/OrganizerOperations";

const sections = {
  overview: { label: "Overview", icon: "grid" },
  catalog: { label: "Catalog", icon: "box" },
  bookings: { label: "Inquiries", icon: "clipboard" },
  messages: { label: "Messages", icon: "message" },
  quotations: { label: "Quotations", icon: "clipboard" },
  calendar: { label: "Schedule", icon: "calendar" },
  billing: { label: "Billing", icon: "chart" },
} as const;

export type OrganizerSection = keyof typeof sections;

export function isOrganizerSection(
  section: string,
): section is OrganizerSection {
  return Object.hasOwn(sections, section);
}

export function OrganizerShell({
  organizer,
  section,
  inquiryId,
  conversationId,
}: {
  organizer: OrganizerMembership;
  section: OrganizerSection;
  inquiryId?: string;
  conversationId?: string;
}) {
  const base = organizerWorkspaceHref(organizer.id);
  const storefront = `/o/${encodeURIComponent(organizer.slug)}`;

  const nav: DemoNavItem[] = Object.entries(sections).map(([key, item]) => ({
    ...item,
    href: key === "overview" ? base : `${base}/${key}`,
  }));

  return (
    <NotificationProvider>
      <WorkspaceSessionShell
        title={organizer.name}
        nav={nav}
        activeHref={section === "overview" ? base : `${base}/${section}`}
        homeHref={storefront}
        homeLabel="Visit storefront"
      >
        <PageHeader
          title={
            section === "overview" ? organizer.name : sections[section].label
          }
        />
        {section === "overview" ? (
          <Panel title="Organizer workspace">
            <div className="demo-stack">
              <ActionLink href={`${base}/bookings`}>
                Review inquiries
              </ActionLink>
              <ActionLink href={`${base}/catalog`}>Manage catalog</ActionLink>
              <ActionLink href={storefront}>Open storefront</ActionLink>
            </div>
          </Panel>
        ) : section === "catalog" ? (
          <OrganizerCatalogWorkspace organizerSlug={organizer.slug} />
        ) : section === "billing" ? (
          <OrganizerBilling organizerSlug={organizer.slug} />
        ) : (
          <OrganizerOperations
            organizerSlug={organizer.slug}
            section={section}
            workspaceHref={base}
            inquiryId={inquiryId}
            conversationId={conversationId}
          />
        )}
      </WorkspaceSessionShell>
    </NotificationProvider>
  );
}
