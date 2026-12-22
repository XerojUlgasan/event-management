import { Avatar, Badge, DataTable, Icon, Panel } from "@event-management/ui";
import {
  overviewTimeZone,
  type OverviewQuery,
  type OrganizerOverviewData,
} from "@event-management/contracts/organizer-overview";
import { BookingStatusBadge } from "../../../booking-requests/BookingRequestDisplay";
import { organizerBookingHref } from "../../../../lib/navigation/salikha-routes";
import { formatEnPh } from "../../../../lib/utils/formatting/dates";

type Row = OrganizerOverviewData["latest"][number];

function Status({ status, milestone, eventDays }: Row) {
  switch (status) {
    case "published":
      return <Badge tone="success">Published</Badge>;
    case "scheduled":
      return <Badge tone="success">Scheduled</Badge>;
    case "archived":
      return <Badge>Archived</Badge>;
    case "draft":
      return <Badge tone="info">Draft</Badge>;
    default:
      return (
        <BookingStatusBadge
          status={status}
          milestone={milestone}
          eventDays={eventDays}
        />
      );
  }
}

export function LatestRecords({
  category,
  period,
  rows,
  workspaceHref,
}: OverviewQuery & { rows: Row[]; workspaceHref: string }) {
  const title = "Latest " + category;
  const events = category === "events";
  const customer = events || category === "bookings";
  const timeColumn = events ? "Starts" : customer ? "Submitted" : "Created";

  return (
    <Panel as="section" className="overview-latest">
      <h2>
        <Icon name="clipboard" />
        {title}
      </h2>
      <DataTable
        label={title}
        minWidth={0}
        rows={rows}
        rowKey={(row) => row.id}
        emptyMessage={
          <div className="overview-empty">
            <Icon name="calendar" size={26} />
            No {category} {period === "day" ? "today" : "this " + period}.
          </div>
        }
        columns={[
          {
            key: "name",
            header: customer ? "Customer" : "Name",
            cell: (row) => (
              <div className="overview-record">
                <span aria-hidden="true">
                  {customer ? (
                    <Avatar
                      initials={row.name
                        .trim()
                        .split(/\s+/)
                        .slice(0, 2)
                        .map((word) => word.charAt(0))
                        .join("")
                        .toUpperCase()}
                    />
                  ) : (
                    <Icon name="box" />
                  )}
                </span>
                <div>
                  {row.bookingId ? (
                    <a
                      href={organizerBookingHref(
                        workspaceHref,
                        row.bookingId,
                        "booking",
                        events ? row.id : undefined,
                      )}
                    >
                      {row.name}
                    </a>
                  ) : (
                    row.name
                  )}
                  <small>{row.detail || "—"}</small>
                </div>
              </div>
            ),
          },
          {
            key: "detail",
            header: customer
              ? "Event"
              : category === "venues"
                ? "Location"
                : "Type",
            cell: (row) => row.detail || "—",
          },
          {
            key: "status",
            header: "Status",
            cell: (row) => <Status {...row} />,
          },
          {
            key: "time",
            header: (
              <>
                {timeColumn} <Icon name="arrow" size={13} />
              </>
            ),
            cell: (row) => (
              <time dateTime={row.at}>
                {period !== "day" && (
                  <span>
                    {formatEnPh(new Date(row.at), {
                      timeZone: overviewTimeZone,
                      month: "short",
                      day: "numeric",
                    })}
                  </span>
                )}
                <span>
                  {formatEnPh(new Date(row.at), {
                    timeZone: overviewTimeZone,
                    hour: "numeric",
                    minute: "2-digit",
                    hour12: true,
                  })}
                </span>
              </time>
            ),
          },
        ]}
      />
    </Panel>
  );
}
