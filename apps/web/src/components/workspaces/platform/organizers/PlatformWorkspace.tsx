import { ActionLink, PageHeader, Panel } from "@event-management/ui";
import type { OrganizerMembership } from "../../../../lib/data/auth/session";
import {
  platformOrganizerHref,
  platformOrganizersPath,
  platformPath,
} from "../../../../lib/navigation/salikha-routes";
import type { DemoNavItem } from "../../../salikha/DemoWorkspaceShell";
import { WorkspaceSessionShell } from "../../../salikha/WorkspaceSessionShell";

export type PlatformOrganizer = OrganizerMembership & {
  description: string;
  location: string;
};

const nav: DemoNavItem[] = [
  { href: platformPath, label: "Overview", icon: "grid" },
  { href: platformOrganizersPath, label: "Organizers", icon: "users" },
];

export function PlatformWorkspace({
  organizers,
  organizer,
  overview,
}: {
  organizers: PlatformOrganizer[];
  organizer?: PlatformOrganizer;
  overview: boolean;
}) {
  return (
    <WorkspaceSessionShell
      title="Super Admin"
      nav={nav}
      activeHref={overview ? platformPath : platformOrganizersPath}
      homeHref="/"
      homeLabel="Visit SALIKHA"
    >
      <PageHeader
        title={
          organizer?.name ?? (overview ? "Platform overview" : "Organizers")
        }
        description={organizer?.location || undefined}
      />
      {organizer ? (
        <Panel title="Business profile">
          <div className="demo-stack">
            {organizer.description && <p>{organizer.description}</p>}
            <ActionLink href={`/o/${encodeURIComponent(organizer.slug)}`}>
              Visit storefront
            </ActionLink>
          </div>
        </Panel>
      ) : (
        <Panel title={`Registered organizers (${organizers.length})`}>
          {organizers.map(({ id, name, location }) => (
            <a
              className="demo-record"
              key={id}
              href={platformOrganizerHref(id)}
            >
              <strong>{name}</strong>
              {location && <span className="demo-muted">{location}</span>}
            </a>
          ))}
        </Panel>
      )}
    </WorkspaceSessionShell>
  );
}
