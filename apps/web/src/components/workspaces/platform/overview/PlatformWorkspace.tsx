import { useRef, useState, useSyncExternalStore } from "react";
import {
  Badge,
  Icon,
  PageHeader,
  Panel,
  type IconName,
} from "@event-management/ui";
import {
  DEMO_TODAY,
  getPlatformCounts,
  type PlatformState,
} from "../../../../demo/salikha/platform";
import {
  platformAuditPath,
  platformCasesPath,
  platformOrganizersPath,
  platformPath,
  platformSubscriptionsPath,
} from "../../../../lib/navigation/salikha-routes";
import {
  getPlatformSeed,
  getPlatformState,
  subscribePlatformState,
} from "../../../../lib/services/salikha/platform-demo";
import { WorkspaceSessionShell } from "../../../salikha/WorkspaceSessionShell";
import {
  PlatformAuditLog,
  RecentPlatformActivity,
} from "../audit/PlatformActivity";
import { platformDate } from "../records/PlatformRecords";
import { PlatformCases } from "../cases/PlatformCases";
import { PlatformOrganizers } from "../organizers/PlatformOrganizers";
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

function PlatformOverview({ state }: { state: PlatformState }) {
  const counts = getPlatformCounts(state);
  const queues = [
    {
      title: "Pending verification",
      description: "Review submitted organizer documents",
      count: counts.pendingReview,
      href: platformOrganizersPath + "?filter=pending",
      icon: "clipboard",
    },
    {
      title: "Expiring plans",
      description: "Subscriptions ending within 30 days",
      count: counts.expiringWithin30,
      href: platformSubscriptionsPath + "?filter=within-30",
      icon: "calendar",
    },
    {
      title: "Expired plans",
      description: "Subscriptions past their end date",
      count: counts.expired,
      href: platformSubscriptionsPath + "?filter=expired",
      icon: "card",
    },
    {
      title: "Open cases",
      description: "Reports awaiting resolution",
      count: counts.openCases,
      href: platformCasesPath + "?filter=unresolved",
      icon: "alert",
    },
  ] satisfies {
    title: string;
    description: string;
    count: number;
    href: string;
    icon: IconName;
  }[];
  const metrics = [
    {
      label: "Registered organizers",
      value: counts.totalOrganizers,
      icon: "users",
    },
    { label: "Live storefronts", value: counts.liveStorefronts, icon: "box" },
    { label: "Active plans", value: counts.activePlans, icon: "card" },
  ] satisfies { label: string; value: number; icon: IconName }[];

  return (
    <div className="platform-overview">
      <Panel
        as="section"
        className="platform-attention"
        title={<h2>Needs attention</h2>}
      >
        <ul className="platform-queues">
          {queues.map(({ title, description, count, href, icon }) => (
            <li key={href}>
              <a href={href}>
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
          ))}
        </ul>
      </Panel>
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
      <Panel
        as="section"
        className="platform-overview-activity"
        title={<h2>Recent activity</h2>}
        action={
          <a className="platform-text-link" href={platformAuditPath}>
            View audit log <Icon name="arrow" size={15} />
          </a>
        }
      >
        <RecentPlatformActivity
          state={state}
          entries={state.audit.slice(0, 4)}
        />
      </Panel>
    </div>
  );
}

export default function PlatformWorkspace({
  view,
  recordId,
  initialFilter,
}: {
  view: keyof typeof navigation;
  recordId?: string;
  initialFilter: string;
}) {
  const state = useSyncExternalStore(
    subscribePlatformState,
    getPlatformState,
    getPlatformSeed,
  );
  const [notice, setNotice] = useState("");
  const noticeRef = useRef<HTMLParagraphElement>(null);
  const isDetail = Boolean(recordId);

  function notify(message: string) {
    setNotice(message);
    // A successful action can remove its opener from the filtered queue.
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) noticeRef.current?.focus();
    });
  }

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
          <div className="platform-demo-note">
            <Badge tone="cream">Demo data</Badge>
            <span>Changes stay in this browser.</span>
            {(view === "" || view === "subscriptions") && (
              <span className="platform-snapshot">
                Snapshot{" "}
                <time dateTime={DEMO_TODAY}>{platformDate(DEMO_TODAY)}</time>
              </span>
            )}
          </div>
          {!isDetail && <PageHeader title={navigation[view].title} />}
          <p
            className="platform-notice"
            role="status"
            ref={noticeRef}
            tabIndex={-1}
          >
            {notice}
          </p>
          {view === "" && <PlatformOverview state={state} />}
          {view === "organizers" && (
            <PlatformOrganizers
              state={state}
              recordId={recordId}
              initialFilter={initialFilter}
              notify={notify}
            />
          )}
          {view === "subscriptions" && (
            <PlatformSubscriptions
              state={state}
              initialFilter={initialFilter}
              notify={notify}
            />
          )}
          {view === "cases" && (
            <PlatformCases
              state={state}
              recordId={recordId}
              initialFilter={initialFilter}
              notify={notify}
            />
          )}
          {view === "audit-log" && <PlatformAuditLog state={state} />}
        </div>
      </WorkspaceSessionShell>
    </div>
  );
}
