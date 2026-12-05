import {
  Badge,
  Icon,
  PageHeader,
  Panel,
  type IconName,
} from "@event-management/ui";
import type { PlatformOrganizer } from "../../../../lib/data/salikha/platform";
import {
  platformAuditPath,
  platformCasesPath,
  platformOrganizersPath,
  platformPath,
  platformSubscriptionsPath,
} from "../../../../lib/navigation/salikha-routes";
import {
  matchesSubscriptionFilter,
  type PlatformSubscriptionRow,
} from "../../../../lib/services/salikha/platform-subscriptions";
import { WorkspaceSessionShell } from "../../../salikha/WorkspaceSessionShell";
import {
  PlatformOrganizerDetails,
  PlatformOrganizers,
} from "../organizers/PlatformOrganizers";
import { PlatformSubscriptions } from "../subscriptions/PlatformSubscriptions";

const navigation = {
  "": {
    href: platformPath,
    label: "Overview",
    icon: "grid",
    title: "Platform overview",
  },
  organizers: {
    href: platformOrganizersPath,
    label: "Organizers",
    icon: "users",
    title: "Organizers",
  },
  subscriptions: {
    href: platformSubscriptionsPath,
    label: "Subscriptions",
    icon: "card",
    title: "Subscriptions",
  },
  cases: {
    href: platformCasesPath,
    label: "Cases",
    icon: "alert",
    title: "Cases",
  },
  "audit-log": {
    href: platformAuditPath,
    label: "Audit log",
    icon: "clipboard",
    title: "Audit log",
  },
} satisfies Record<
  string,
  { href: string; label: string; icon: IconName; title: string }
>;

const subscriptionQueues = [
  {
    title: "Expiring plans",
    description: "Subscriptions ending within 30 days",
    filter: "within-30",
    icon: "calendar",
  },
  {
    title: "Expired plans",
    description: "Subscriptions that have reached their expiry",
    filter: "expired",
    icon: "card",
  },
] satisfies {
  title: string;
  description: string;
  filter: string;
  icon: IconName;
}[];

function PlatformOverview({
  organizers,
  subscriptions,
}: {
  organizers: PlatformOrganizer[];
  subscriptions: PlatformSubscriptionRow[];
}) {
  const metrics = [
    {
      label: "Registered organizers",
      value: organizers.length,
      icon: "users",
    },
    {
      label: "Published storefronts",
      value: organizers.filter(({ publishedAt }) => publishedAt).length,
      icon: "box",
    },
    {
      label: "Active plans",
      value: subscriptions.filter(
        ({ status }) =>
          status === "active" ||
          status === "within-7" ||
          status === "within-30",
      ).length,
      icon: "card",
    },
  ] satisfies { label: string; value: number; icon: IconName }[];

  return (
    <>
      <div className="platform-metrics">
        {metrics.map(({ label, value, icon }) => (
          <Panel key={label} className="platform-metric">
            <dl>
              <dt>
                <Icon name={icon} size={17} />
                {label}
              </dt>
              <dd>{value}</dd>
            </dl>
          </Panel>
        ))}
      </div>
      <Panel as="section" title={<h2>Needs attention</h2>}>
        <ul className="platform-queues">
          {subscriptionQueues.map(({ title, description, filter, icon }) => {
            const count = subscriptions.filter((row) =>
              matchesSubscriptionFilter(row, filter),
            ).length;

            return (
              <li key={filter}>
                <a href={`${platformSubscriptionsPath}?filter=${filter}`}>
                  <span
                    className="platform-queue-icon"
                    data-attention={count > 0 || undefined}
                  >
                    <Icon name={icon} size={18} />
                  </span>
                  <span className="platform-queue-title">
                    <strong>{title}</strong>
                    <small>{description}</small>
                  </span>
                  <Badge tone={count ? "warning" : "neutral"} variant="counter">
                    {count}
                  </Badge>
                  <Icon name="chevron" size={16} />
                </a>
              </li>
            );
          })}
        </ul>
      </Panel>
    </>
  );
}

export default function PlatformWorkspace({
  view,
  organizer,
  organizers,
  subscriptions,
  initialFilter,
}: {
  view: keyof typeof navigation;
  organizer?: PlatformOrganizer;
  organizers: PlatformOrganizer[];
  subscriptions: PlatformSubscriptionRow[];
  initialFilter: string;
}) {
  return (
    <div className="platform-workspace">
      <a className="platform-skip" href="#platform-content">
        Skip to content
      </a>
      <WorkspaceSessionShell
        title="Super Admin"
        nav={Object.values(navigation)}
        activeHref={navigation[view].href}
        homeHref="/"
        homeLabel="Visit SALIKHA"
      >
        <div
          className="platform-stack platform-content"
          id="platform-content"
          tabIndex={-1}
        >
          {!organizer && <PageHeader title={navigation[view].title} />}
          {view === "" && (
            <PlatformOverview
              organizers={organizers}
              subscriptions={subscriptions}
            />
          )}
          {view === "organizers" &&
            (organizer ? (
              <PlatformOrganizerDetails
                organizer={organizer}
                subscription={subscriptions.find(
                  ({ organizerId }) => organizerId === organizer.id,
                )}
              />
            ) : (
              <PlatformOrganizers
                organizers={organizers}
                initialFilter={initialFilter}
              />
            ))}
          {view === "subscriptions" && (
            <PlatformSubscriptions
              subscriptions={subscriptions}
              initialFilter={initialFilter}
            />
          )}
          {view === "cases" && (
            <Panel as="section">
              <p className="platform-unavailable">
                Case intake, assignment, investigation, and organizer access
                restrictions are unavailable in the platform workspace.
              </p>
            </Panel>
          )}
          {view === "audit-log" && (
            <Panel as="section">
              <p className="platform-unavailable">
                The platform audit log is unavailable. Platform staff actions do
                not have a saved audit history yet.
              </p>
            </Panel>
          )}
        </div>
      </WorkspaceSessionShell>
    </div>
  );
}
