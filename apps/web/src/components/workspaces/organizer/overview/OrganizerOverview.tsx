import { useEffect, useRef, useState } from "react";
import { Button, Dialog, Icon } from "@event-management/ui";
import type { DayChangeRequest } from "@event-management/contracts/booking-requests";
import {
  getOrganizerInquiry,
  getOrganizerWeek,
  getOverviewAttention,
  type OrganizerEventDay,
} from "../../../../lib/data/booking-requests/organizer-operations";
import { OrganizerEventChat } from "../operations/OrganizerOperations";
import { InquiryDetails } from "../operations/InquiryDetails";
import { useOperation } from "../operations/use-operation";
import { OrganizerReports } from "./OrganizerReports";
import { NeedsAttention } from "./NeedsAttention";
import { dateLabel, NextEvent, WeekSchedule } from "./WeekSchedule";
import "../../../../styles/workspaces/organizer/organizer-home.css";

type Workspace = { organizerId: string; slug: string; canQuote: boolean };

type Props = Workspace & {
  workspaceHref: string;
  requests: DayChangeRequest[];
  requestLoading: boolean;
  requestError: string;
  reloadRequests: () => void;
};

function EventDetails({
  organizerId,
  slug,
  canQuote,
  event,
  close,
  refresh,
}: Workspace & {
  event: OrganizerEventDay;
  close: () => void;
  refresh: () => void;
}) {
  const inquiry = useOperation(
    () => getOrganizerInquiry(organizerId, event.inquiryId),
    event.inquiryId,
    true,
  );

  const changed = useRef(false);

  if (!inquiry.data)
    return (
      <Dialog title="Event details" onClose={close}>
        {inquiry.error ? (
          <div role="alert">
            <p>Couldn’t load event details.</p>
            <Button variant="secondary" onClick={inquiry.reload}>
              Try again
            </Button>
          </div>
        ) : (
          <p role="status">Loading event details…</p>
        )}
      </Dialog>
    );

  return (
    <InquiryDetails
      organizerId={organizerId}
      organizerSlug={slug}
      inquiry={inquiry.data}
      chat={
        inquiry.data.conversationId && (
          <OrganizerEventChat
            organizerId={organizerId}
            organizerSlug={slug}
            canQuote={canQuote}
            inquiry={inquiry.data}
            onChange={inquiry.reload}
          />
        )
      }
      initialEventDayId={event.id}
      canQuote={canQuote}
      onChange={() => {
        changed.current = true;
        inquiry.reload();
      }}
      onClose={() => {
        close();

        if (changed.current) refresh();
      }}
    />
  );
}

export function OrganizerOverview(props: Props) {
  const {
    slug,
    workspaceHref,
    requestLoading,
    requestError,
    requests,
    reloadRequests,
  } = props;
  const [selected, select] = useState<OrganizerEventDay>();
  const [reports, showReports] = useState(false);

  const week = useOperation(() => getOrganizerWeek(slug), slug, true);

  const inbox = useOperation(() => getOverviewAttention(slug), slug, true);

  const data = week.data;

  const pending = requests.filter((item) => item.status === "pending");

  const error = !!(inbox.error || requestError || week.error);
  const fresh =
    data &&
    !data.hasBookings &&
    !pending.length &&
    !requestLoading &&
    !error &&
    inbox.data?.total === 0;

  const next = data?.eventDays.find((e) => e.id === data.nextDayId);

  const refresh = () => {
    week.reload();
    inbox.reload();
    reloadRequests();
  };

  useEffect(() => {
    const load = () => {
      week.reload();
      inbox.reload();
    };

    window.addEventListener("focus", load);

    return () => window.removeEventListener("focus", load);
  }, [week.reload, inbox.reload]);

  return (
    <div className="organizer-home">
      <header className="home-title">
        <h1>Overview</h1>
        {data && (
          <time dateTime={data.today}>
            <Icon name="calendar" size={17} />
            {dateLabel(data.today, "full")}
          </time>
        )}
      </header>
      {error && (
        <div className="home-error" role="alert">
          <span>
            Couldn’t load{" "}
            {[
              week.error && "the schedule and monthly totals",
              requestError && "change requests",
              inbox.error && "replies and follow-ups",
            ]
              .filter(Boolean)
              .join(" or ")}
            .
          </span>
          <Button variant="link" onClick={refresh}>
            Try again
          </Button>
        </div>
      )}
      {!data && !week.error ? (
        <div className="home-loading" role="status">
          <span className="sr-only">Loading overview…</span>
          <div />
          <div />
        </div>
      ) : fresh ? (
        <section className="home-card home-new">
          <Icon name="box" size={36} />
          <div>
            <h2>Get ready for your first inquiry</h2>
            <p>
              Review your packages and services so customers know what they can
              book.
            </p>
            <a href={workspaceHref + "/catalog"}>
              Open catalog <Icon name="arrowUpRight" size={16} />
            </a>
          </div>
        </section>
      ) : (
        <div
          className={
            "home-grid" +
            (!next ? " home-no-feature" : "") +
            (data && data.eventDays.length <= 1 ? " home-quiet" : "") +
            (!data ? " home-no-week" : "")
          }
        >
          {next && data && (
            <NextEvent
              event={next}
              week={data}
              open={select}
              workspaceHref={workspaceHref}
            />
          )}
          <NeedsAttention
            workspaceHref={workspaceHref}
            pending={pending}
            inbox={inbox.data}
            loading={requestLoading || (!inbox.data && !inbox.error)}
            incomplete={!!(requestError || inbox.error)}
          />
          {data && (
            <>
              <WeekSchedule
                key={data.today}
                week={data}
                open={select}
                workspaceHref={workspaceHref}
              />
              <section className="home-card home-month">
                <header>
                  <h2>{dateLabel(data.today, "month")}</h2>
                  <Button
                    variant="plain"
                    className="home-link"
                    aria-haspopup="dialog"
                    onClick={() => showReports(true)}
                  >
                    Reports <Icon name="chart" size={15} />
                  </Button>
                </header>
                <dl>
                  {(
                    [
                      [data.month.requests, "Booking requests"],
                      [data.month.scheduled, "Scheduled event days"],
                    ] as const
                  ).map(([count, label]) => (
                    <div key={label}>
                      <dt>{label}</dt>
                      <dd>{count.toLocaleString("en-PH")}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            </>
          )}
        </div>
      )}
      {selected && (
        <EventDetails
          {...props}
          event={selected}
          close={() => select(undefined)}
          refresh={refresh}
        />
      )}
      {reports && (
        <Dialog
          title="Reports"
          className="home-reports"
          onClose={() => showReports(false)}
        >
          <OrganizerReports slug={slug} workspaceHref={workspaceHref} />
        </Dialog>
      )}
    </div>
  );
}
