import { Icon, type IconName } from "@event-management/ui";
import type { DayChangeRequest } from "@event-management/contracts/booking-requests";
import type { OverviewAttention } from "@event-management/contracts/organizer-overview";
import {
  organizerBookingHref,
  organizerChangeRequestsHref,
  organizerMessagesHref,
} from "../../../../lib/navigation/salikha-routes";
import { dateLabel } from "./WeekSchedule";

type Action = {
  key: string;
  title: string;
  detail: string;
  link: string;
  label: string;
  icon: IconName;
};

function changeRow(item: DayChangeRequest, base: string): Action {
  const cancel = item.kind === "cancel";
  const to = item.proposedDate ? " to " + dateLabel(item.proposedDate) : "";

  return {
    key: item.id,
    title: cancel ? "Cancellation request" : "Reschedule request",
    detail: item.customerName + " · " + dateLabel(item.date) + to,
    link: organizerChangeRequestsHref(base),
    label: "Review",
    icon: "calendar",
  };
}

function inquiryRow(
  item: OverviewAttention["items"][number],
  base: string,
): Action {
  const follow = item.kind === "follow-up";
  const reply = item.kind === "reply";
  const summary = reply && item.detail ? "“" + item.detail + "”" : item.detail;

  return {
    key: item.inquiryId,
    title: follow ? "Follow-up due" : reply ? item.customer : "New inquiry",
    detail:
      [
        !reply && item.customer,
        follow && summary ? null : item.eventType,
        summary,
      ]
        .filter(Boolean)
        .join(" · ") || "Customer inquiry",
    link: organizerBookingHref(base, item.inquiryId),
    label: follow ? "Follow up" : reply ? "Reply" : "View",
    icon: follow ? "clock" : reply ? "message" : "note",
  };
}

export function NeedsAttention({
  pending,
  inbox,
  workspaceHref,
  loading,
  incomplete,
}: {
  workspaceHref: string;
  pending: DayChangeRequest[];
  inbox?: OverviewAttention;
  loading: boolean;
  incomplete: boolean;
}) {
  const total = pending.length + (inbox?.total ?? 0);

  const moreInquiries = (inbox?.total ?? 0) > 0;

  const items = [
    ...pending.slice(0, 4).map((item) => changeRow(item, workspaceHref)),
    ...(inbox?.items ?? []).map((item) => inquiryRow(item, workspaceHref)),
  ].slice(0, 4);

  return (
    <section className="home-card home-attention">
      <header>
        <h2>
          Needs attention{" "}
          {!loading && !incomplete && total > 0 && <span>{total}</span>}
        </h2>
        {total > 4 && (
          <a
            className="home-link"
            href={
              moreInquiries
                ? organizerMessagesHref(workspaceHref)
                : organizerChangeRequestsHref(workspaceHref)
            }
          >
            {moreInquiries ? "Messages" : "Changes"}{" "}
            <Icon name="arrowUpRight" size={15} />
          </a>
        )}
      </header>
      {items.length > 0 ? (
        <ul>
          {items.map((item) => (
            <li key={item.key}>
              <a href={item.link} className="home-entry">
                <span className={"home-icon home-icon-" + item.icon}>
                  <Icon name={item.icon} size={19} />
                </span>
                <span className="home-copy">
                  <strong>{item.title}</strong>
                  <span>{item.detail}</span>
                </span>
                <span className="home-action">{item.label}</span>
              </a>
            </li>
          ))}
        </ul>
      ) : loading ? (
        <p role="status">Checking for pending work…</p>
      ) : incomplete ? (
        <p>Some requests may be missing.</p>
      ) : (
        <div className="home-empty">
          <strong>You’re caught up.</strong>
          <p>No pending changes, replies or follow-ups.</p>
        </div>
      )}
    </section>
  );
}
