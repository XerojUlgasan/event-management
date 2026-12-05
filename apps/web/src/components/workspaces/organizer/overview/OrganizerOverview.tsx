import { useEffect, useState, type ReactNode } from "react";
import { calendarDateInTimeZone } from "@event-management/contracts/calendar-date";
import {
  ActionLink,
  Badge,
  Icon,
  PageHeader,
  Panel,
} from "@event-management/ui";
import {
  bookingDate,
  bookingStatusLabels,
  BookingStatusBadge,
} from "../../../booking-requests/BookingRequestDisplay";
import type { OrganizerMembership } from "../../../../lib/data/auth/session";
import {
  getOrganizerInquiries,
  getOrganizerSchedule,
  type OrganizerEventDay,
} from "../../../../lib/data/booking-requests/organizer-operations";
import { organizerBookingHref } from "../../../../lib/navigation/salikha-routes";
import { formatEnPh } from "../../../../lib/utils/formatting/dates";
import "../../../../styles/workspaces/organizer/overview.css";

const previewSize = 3;
const scheduleTimeZone = "Asia/Manila";

async function loadRecentInquiries(slug: string) {
  const { bookingRequests } = await getOrganizerInquiries(slug);

  return bookingRequests.slice(0, previewSize);
}

async function loadUpcomingDays(slug: string) {
  const month = calendarDateInTimeZone(new Date(), scheduleTimeZone).slice(
    0,
    7,
  );
  const { eventDays } = await getOrganizerSchedule(slug, month);
  const now = Date.now();

  return {
    monthLabel: formatEnPh(new Date(`${month}-01T00:00:00Z`), {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }),
    days: eventDays
      .filter(
        ({ status, startsAt }) =>
          status === "scheduled" && Date.parse(startsAt) >= now,
      )
      .slice(0, previewSize),
  };
}

function OverviewPreview<T>({
  slug,
  load,
  loading,
  failure,
  children,
}: {
  slug: string;
  load: (slug: string) => Promise<T>;
  loading: string;
  failure: string;
  children: (data: T) => ReactNode;
}) {
  const [result, setResult] = useState<
    { slug: string; data: T } | { slug: string; failed: true }
  >();

  useEffect(() => {
    let current = true;
    load(slug).then(
      (data) => {
        if (current) setResult({ slug, data });
      },
      () => {
        if (current) setResult({ slug, failed: true });
      },
    );

    return () => {
      current = false;
    };
  }, [load, slug]);

  return (
    <div aria-live="polite">
      {result?.slug !== slug ? (
        <p className="organizer-overview-state">{loading}</p>
      ) : "failed" in result ? (
        <p className="organizer-overview-state organizer-overview-state--error">
          {failure}
        </p>
      ) : (
        children(result.data)
      )}
    </div>
  );
}

function eventDayTime({ startsAt, endsAt, timeZone }: OrganizerEventDay) {
  const start = new Date(startsAt);
  const end = new Date(endsAt);
  const zone = timeZone ?? "UTC";

  try {
    const sameDay =
      calendarDateInTimeZone(start, zone) === calendarDateInTimeZone(end, zone);
    const formatter = new Intl.DateTimeFormat("en-PH", {
      timeStyle: "short",
      timeZone: zone,
      ...(sameDay ? {} : { dateStyle: "medium" }),
    });

    return `${formatter.formatRange(start, end)} · ${zone}`;
  } catch {
    return "Event time unavailable";
  }
}

export function OrganizerOverview({
  organizer,
  workspaceHref,
  storefrontHref,
}: {
  organizer: OrganizerMembership;
  workspaceHref: string;
  storefrontHref: string | null;
}) {
  const inquiriesHref = `${workspaceHref}/bookings`;
  const scheduleHref = `${workspaceHref}/calendar`;
  const catalogHref = `${workspaceHref}/catalog`;

  return (
    <div className="organizer-overview">
      <Panel className="organizer-overview-heading">
        <PageHeader
          title={organizer.name}
          description={
            <Badge tone={organizer.isPublic === true ? "success" : "neutral"}>
              {organizer.isPublic === true
                ? "Public storefront"
                : organizer.isPublic === false
                  ? "Private storefront"
                  : "Storefront visibility unavailable"}
            </Badge>
          }
          actions={
            <ActionLink href={inquiriesHref} variant="solid">
              Review inquiries
            </ActionLink>
          }
        />
      </Panel>

      <div className="organizer-overview-previews">
        <Panel
          as="section"
          aria-labelledby="organizer-overview-inquiries"
          title={<h2 id="organizer-overview-inquiries">Recent inquiries</h2>}
        >
          <OverviewPreview
            slug={organizer.slug}
            load={loadRecentInquiries}
            loading="Loading recent inquiries…"
            failure="Couldn’t load recent inquiries. Open Review inquiries to try again."
          >
            {(inquiries) =>
              inquiries.length ? (
                <ul className="organizer-overview-list">
                  {inquiries.map((inquiry) => (
                    <li key={inquiry.id}>
                      <a href={organizerBookingHref(workspaceHref, inquiry.id)}>
                        <span className="organizer-overview-row-copy">
                          <strong>{inquiry.eventType}</strong>
                          <span>{inquiry.contactName}</span>
                          <span>
                            Requested · {bookingDate(inquiry.preferredDate)}
                          </span>
                        </span>
                        <span className="organizer-overview-row-meta">
                          {Object.hasOwn(
                            bookingStatusLabels,
                            inquiry.status,
                          ) ? (
                            <BookingStatusBadge status={inquiry.status} />
                          ) : (
                            <Badge>Status unavailable</Badge>
                          )}
                          <Icon name="chevron" size={16} />
                        </span>
                      </a>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="organizer-overview-state">
                  No inquiries yet.{" "}
                  {storefrontHref
                    ? "Share your storefront with customers so they can send an inquiry."
                    : "Open your inquiry list to check for new submissions."}
                </p>
              )
            }
          </OverviewPreview>
        </Panel>

        <Panel
          as="section"
          aria-labelledby="organizer-overview-schedule"
          title={<h2 id="organizer-overview-schedule">Upcoming event days</h2>}
          action={<ActionLink href={scheduleHref}>View schedule</ActionLink>}
        >
          <OverviewPreview
            slug={organizer.slug}
            load={loadUpcomingDays}
            loading="Loading scheduled event days…"
            failure="Couldn’t load upcoming event days. Open View schedule to try again."
          >
            {({ days, monthLabel }) => (
              <>
                <p className="organizer-overview-month">{monthLabel}</p>
                {days.length ? (
                  <ul className="organizer-overview-list">
                    {days.map((day) => (
                      <li key={day.id}>
                        <a
                          href={organizerBookingHref(
                            workspaceHref,
                            day.inquiryId,
                          )}
                        >
                          <span className="organizer-overview-row-copy">
                            <strong>{day.eventType ?? "Event inquiry"}</strong>
                            {day.contactName ? (
                              <span>{day.contactName}</span>
                            ) : null}
                            <time dateTime={day.day}>
                              {bookingDate(day.day)}
                            </time>
                            <span>{eventDayTime(day)}</span>
                          </span>
                          <Icon name="chevron" size={16} />
                        </a>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="organizer-overview-state">
                    No upcoming event days this month. View the schedule to
                    check other months.
                  </p>
                )}
              </>
            )}
          </OverviewPreview>
        </Panel>
      </div>

      <nav className="organizer-overview-actions" aria-label="Business links">
        <ActionLink href={catalogHref}>Manage catalog</ActionLink>
        {storefrontHref ? (
          <ActionLink href={storefrontHref}>Open storefront</ActionLink>
        ) : null}
      </nav>
    </div>
  );
}
