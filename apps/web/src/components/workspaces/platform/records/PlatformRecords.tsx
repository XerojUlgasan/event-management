import { useState, type ReactNode, type SubmitEvent } from "react";
import {
  Badge,
  Button,
  Dialog,
  FormField,
  Tabs,
  Textarea,
  type BadgeTone,
  type TabItem,
} from "@event-management/ui";
import {
  getSubscriptionStatus,
  type PlatformOrganizer,
} from "../../../../demo/salikha/platform";
import { platformOrganizerHref } from "../../../../lib/navigation/salikha-routes";
import { formatEnPhDate } from "../../../../lib/utils/formatting/dates";

const verification = {
  pending: ["Pending review", "warning"],
  verified: ["Verified", "success"],
  "changes-requested": ["Changes requested", "info"],
  rejected: ["Rejected", "danger"],
} satisfies Record<PlatformOrganizer["verification"], [string, BadgeTone]>;

export const planNames = { starter: "Starter", studio: "Studio" };

export function VerificationBadge({
  value,
}: {
  value: PlatformOrganizer["verification"];
}) {
  const [label, tone] = verification[value];

  return <Badge tone={tone}>{label}</Badge>;
}

export function AccessBadge({ organizer }: { organizer: PlatformOrganizer }) {
  return organizer.access === "restricted" ? (
    <Badge tone="danger">Restricted</Badge>
  ) : (
    <Badge tone="neutral">Allowed</Badge>
  );
}

export function StorefrontBadge({
  organizer,
}: {
  organizer: PlatformOrganizer;
}) {
  return organizer.storefront === "live" ? (
    <Badge tone="success">Live</Badge>
  ) : (
    <Badge tone="neutral">Draft</Badge>
  );
}

export function SubscriptionBadge({
  organizer,
}: {
  organizer: PlatformOrganizer;
}) {
  const status = getSubscriptionStatus(organizer);
  const statuses = {
    expired: ["Expired", "danger"],
    "within-7": ["Ends within 7 days", "warning"],
    "within-30": ["Ends within 30 days", "gold"],
    active: ["Active", "success"],
    unassigned: ["Unassigned", "neutral"],
  } satisfies Record<typeof status, [string, BadgeTone]>;
  const [label, tone] = statuses[status];

  return <Badge tone={tone}>{label}</Badge>;
}

export function OrganizerLink({ organizer }: { organizer: PlatformOrganizer }) {
  return (
    <a
      className="platform-record-link"
      href={platformOrganizerHref(organizer.id)}
    >
      <strong>{organizer.name}</strong>
      <small translate="no">{organizer.slug}</small>
    </a>
  );
}

export function platformDate(value: string) {
  return formatEnPhDate(new Date(value), "Asia/Manila");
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

export function PlatformActionDialog({
  title,
  intro,
  submitLabel,
  children,
  onClose,
  onSubmit,
  optionalReason = false,
  danger = false,
}: {
  title: string;
  intro: string;
  submitLabel: string;
  children?: ReactNode;
  onClose: () => void;
  onSubmit: (data: FormData, reason: string) => void;
  optionalReason?: boolean;
  danger?: boolean;
}) {
  const [error, setError] = useState("");

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const reason = String(data.get("reason") ?? "").trim();

    if (!reason && !optionalReason) {
      setError("Enter a reason to save this change.");
      event.currentTarget
        .querySelector<HTMLTextAreaElement>("[name=reason]")
        ?.focus();

      return;
    }

    try {
      onSubmit(data, reason);
      onClose();
    } catch (issue) {
      setError(
        issue instanceof Error
          ? issue.message
          : "Could not save the demo change.",
      );
    }
  }

  return (
    <Dialog
      title={title}
      intro={intro}
      onClose={onClose}
      className="platform-action-dialog"
    >
      <form className="platform-form" onSubmit={submit} autoComplete="off">
        {children}
        <FormField label={optionalReason ? "Reason (optional)" : "Reason"}>
          {(props) => (
            <Textarea
              {...props}
              name="reason"
              rows={3}
              required={!optionalReason}
              maxLength={500}
            />
          )}
        </FormField>
        {error && (
          <p className="platform-error" role="alert">
            {error}
          </p>
        )}
        <div className="platform-actions">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant={danger ? "danger" : "primary"} type="submit">
            {submitLabel}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
