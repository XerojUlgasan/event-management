import { ActivityList, Badge, type BadgeTone } from "@event-management/ui";
import type { DemoOrganizer } from "../../demo/salikha/organizers";

export const verificationLabel: Record<DemoOrganizer["verification"], string> =
  {
    draft: "Not submitted",
    pending: "Pending review",
    approved: "Verified",
    "changes-requested": "Changes requested",
  };

const verificationTone: Record<DemoOrganizer["verification"], BadgeTone> = {
  draft: "neutral",
  pending: "warning",
  approved: "success",
  "changes-requested": "danger",
};

export function VerificationBadge({
  status,
}: {
  status: DemoOrganizer["verification"];
}) {
  return (
    <Badge tone={verificationTone[status]}>{verificationLabel[status]}</Badge>
  );
}

const activityDate = new Intl.DateTimeFormat("en-PH", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Asia/Manila",
});

export function OrganizerActivity({
  items,
}: {
  items: DemoOrganizer["activity"];
}) {
  if (!items.length) return <p className="demo-muted">No activity yet.</p>;

  return (
    <ActivityList
      className="demo-activity"
      items={items.map(({ message, date }) => ({
        title: message,
        detail: (
          <time dateTime={date}>{activityDate.format(new Date(date))}</time>
        ),
      }))}
    />
  );
}
