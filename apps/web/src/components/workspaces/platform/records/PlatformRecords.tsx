import { useState, type ReactNode } from "react";
import {
  Badge,
  Tabs,
  type BadgeTone,
  type TabItem,
} from "@event-management/ui";
import type { PlatformOrganizer } from "../../../../lib/data/salikha/platform";
import { platformOrganizerHref } from "../../../../lib/navigation/salikha-routes";
import type {
  PlatformSubscriptionRow,
  PlatformSubscriptionStatus,
} from "../../../../lib/services/salikha/platform-subscriptions";

const subscriptionStatuses = {
  expired: ["Expired", "danger"],
  "within-7": ["Ends within 7 days", "warning"],
  "within-30": ["Ends within 30 days", "gold"],
  active: ["Active", "success"],
  unassigned: ["No plan assigned", "neutral"],
  "no-expiry": ["No expiry set", "neutral"],
} satisfies Record<PlatformSubscriptionStatus, [string, BadgeTone]>;

export function StorefrontBadge({
  publishedAt,
}: Pick<PlatformOrganizer, "publishedAt">) {
  return publishedAt ? (
    <Badge tone="success">Published</Badge>
  ) : (
    <Badge>Private</Badge>
  );
}

export function SubscriptionPlan({
  subscription,
}: {
  subscription: PlatformSubscriptionRow;
}) {
  const { planCode, status } = subscription;
  const [label, tone] = subscriptionStatuses[status];

  return (
    <span className="platform-cell-stack">
      {planCode && (
        <strong>{planCode === "starter" ? "Starter" : planCode}</strong>
      )}
      <Badge tone={tone}>{label}</Badge>
    </span>
  );
}

export function OrganizerLink({
  id,
  name,
  slug,
}: {
  id: string;
  name: string;
  slug?: string;
}) {
  return (
    <a className="platform-record-link" href={platformOrganizerHref(id)}>
      <strong>{name}</strong>
      {slug && <small translate="no">{slug}</small>}
    </a>
  );
}

export function FilterTabs({
  initial,
  items,
  label,
  children,
}: {
  initial: string;
  items: TabItem[];
  label: string;
  children: (filter: string) => ReactNode;
}) {
  const [selected, setSelected] = useState(initial);

  const filter = items.some((item) => item.value === selected)
    ? selected
    : "all";

  function change(value: string) {
    setSelected(value);
    const url = new URL(window.location.href);

    if (value === "all") url.searchParams.delete("filter");
    else url.searchParams.set("filter", value);

    window.history.replaceState(window.history.state, "", url);
  }

  return (
    <>
      <Tabs
        aria-label={label}
        className="platform-filters"
        active={filter}
        items={items}
        onChange={change}
      />
      {children(filter)}
    </>
  );
}
