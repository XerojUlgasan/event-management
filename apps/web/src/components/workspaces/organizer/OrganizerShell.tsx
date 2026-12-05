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
import { WorkspaceModeSwitch } from "../../salikha/WorkspaceModeSwitch";
import { OrganizerCatalogWorkspace } from "./catalog/OrganizerCatalogWorkspace";
import { OrganizerOperations } from "./operations/OrganizerOperations";
import { OrganizerBilling } from "./settings/OrganizerBilling";
import { OrganizerSetup } from "./settings/OrganizerSetup";

const sections = {
  overview: { label: "Overview", icon: "grid" },
  catalog: { label: "Catalog", icon: "box" },
  bookings: { label: "Inquiries", icon: "clipboard" },
  messages: { label: "Messages", icon: "message" },
  quotations: { label: "Quotations", icon: "clipboard" },
  calendar: { label: "Schedule", icon: "calendar" },
  billing: { label: "Billing", icon: "chart" },
  setup: { label: "Set up your business", icon: "settings" },
} as const;

export type OrganizerSection = keyof typeof sections;

export function isOrganizerSection(
  section: string,
): section is OrganizerSection {
  return Object.hasOwn(sections, section);
}

export function OrganizerShell({
  organizer,
  accountId,
  section,
  inquiryId,
  conversationId,
}: {
  organizer: OrganizerMembership;
  accountId: string;
  section: OrganizerSection;
  inquiryId?: string;
  conversationId?: string;
}) {
  const base = organizerWorkspaceHref(organizer.id);
  const storefront =
    organizer.isPublic === false
      ? null
      : `/o/${encodeURIComponent(organizer.slug)}`;

  const nav: DemoNavItem[] = Object.entries(sections)
    .filter(([key]) =>
      organizer.setupRequired ? key === "setup" : key !== "setup",
    )
    .map(([key, item]) => ({
      ...item,
      href: key === "overview" ? base : `${base}/${key}`,
    }));

  return (
    <NotificationProvider>
      <WorkspaceSessionShell
        title={organizer.setupRequired ? "Organizer workspace" : organizer.name}
        nav={nav}
        activeHref={section === "overview" ? base : `${base}/${section}`}
        homeHref={storefront ?? "/organizers"}
        homeLabel={storefront ? "Visit storefront" : "Browse organizers"}
        headerAction={
          <WorkspaceModeSwitch
            active="organizer"
            accountId={accountId}
            organizerHref={section === "setup" ? `${base}/setup` : base}
          />
        }
      >
        <PageHeader
          title={
            section === "overview" ? organizer.name : sections[section].label
          }
        />
        {section === "setup" ? (
          <OrganizerSetup />
        ) : section === "billing" ? (
          <OrganizerBilling
            organizerSlug={organizer.slug}
            organizerName={organizer.name}
          />
        ) : section === "overview" ? (
          <Panel title="Organizer workspace">
            <div className="demo-stack">
              <ActionLink href={`${base}/bookings`}>
                Review inquiries
              </ActionLink>
              <ActionLink href={`${base}/catalog`}>Manage catalog</ActionLink>
              {storefront ? (
                <ActionLink href={storefront}>Open storefront</ActionLink>
              ) : (
                <p className="demo-muted">
                  Your storefront is private while your business is being set
                  up.
                </p>
              )}
            </div>
          </Panel>
        ) : section === "catalog" ? (
          <OrganizerCatalogWorkspace organizerSlug={organizer.slug} />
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
