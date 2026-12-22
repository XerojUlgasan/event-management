import { useEffect, useState } from "react";
import {
  Button,
  Icon,
  Panel,
  Select,
  Tabs,
  useNotifications,
} from "@event-management/ui";
import {
  overviewQuery,
  type OrganizerOverviewData,
  type OverviewQuery,
} from "@event-management/contracts/organizer-overview";
import { getOrganizerOverview } from "../../../../lib/data/booking-requests/organizer-operations";
import { formatEnPh } from "../../../../lib/utils/formatting/dates";
import { ActivityGrid, Breakdown, Trend } from "./OverviewCharts";
import { LatestRecords } from "./LatestRecords";
import "../../../../styles/workspaces/organizer/overview.css";

const periods = {
  day: "24h",
  week: "1 week",
  month: "1 month",
  year: "1 year",
};

const headings = {
  bookings: ["Bookings", "Booked items"],
  packages: ["Package bookings", "Booked packages"],
  events: ["Scheduled events", "Event types"],
  venues: ["Venue bookings", "Booked venues"],
  services: ["Service bookings", "Booked services"],
};

function periodTitle(start: string, period: OverviewQuery["period"]) {
  const date = new Date(start + "T00:00:00Z");
  const options = { timeZone: "UTC", year: "numeric" } as const;

  if (period === "week") {
    const end = new Date(date);
    end.setUTCDate(date.getUTCDate() + 6);

    return new Intl.DateTimeFormat("en-PH", {
      ...options,
      month: "short",
      day: "numeric",
    }).formatRange(date, end);
  }

  if (period === "day")
    return formatEnPh(date, { ...options, month: "short", day: "numeric" });

  if (period === "month")
    return formatEnPh(date, { ...options, month: "long" });

  return formatEnPh(date, options);
}

export function OrganizerOverview({
  slug,
  workspaceHref,
}: {
  slug: string;
  workspaceHref: string;
}) {
  const [category, setCategory] =
    useState<OverviewQuery["category"]>("bookings");
  const [period, setPeriod] = useState<OverviewQuery["period"]>("day");
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{
    key: string;
    data?: OrganizerOverviewData;
  }>();
  const { notifyError } = useNotifications();
  const key = [slug, category, period, retry].join("/");
  const data = result?.key === key ? result.data : undefined;
  const [active, setActive] = useState<number | null>(null);
  useEffect(() => {
    let current = true;
    setActive(null);
    getOrganizerOverview(slug, { category, period })
      .then((response) => {
        if (current) setResult({ key, data: response });
      })
      .catch((error) => {
        if (!current) return;

        setResult({ key });
        notifyError(error, "Could not load overview.");
      });

    return () => {
      current = false;
    };
  }, [slug, category, period, key, notifyError]);
  const title = category[0].toUpperCase() + category.slice(1);

  return (
    <div className="organizer-overview">
      <header>
        <div className="overview-heading">
          <h1>Overview</h1>
          {data && (
            <small>
              <Icon name="calendar" size={16} />
              {periodTitle(data.start, period)}
            </small>
          )}
        </div>
        <div className="overview-controls">
          <div className="overview-category">
            <Icon name="filter" size={16} />
            <Select
              name="category"
              variant="plain"
              aria-label="Category"
              value={category}
              onChange={(e) =>
                setCategory(overviewQuery.shape.category.parse(e.target.value))
              }
            >
              {overviewQuery.shape.category.options.map((value) => (
                <option key={value} value={value}>
                  {value[0].toUpperCase() + value.slice(1)}
                </option>
              ))}
            </Select>
            <Icon name="chevron" size={15} />
          </div>
          <Tabs
            variant="segmented"
            aria-label="Time range"
            active={period}
            items={overviewQuery.shape.period.options.map((value) => ({
              value,
              label: periods[value],
            }))}
            onChange={(value) =>
              setPeriod(overviewQuery.shape.period.parse(value))
            }
          />
        </div>
      </header>
      {data ? (
        <>
          <div className="overview-charts">
            <Trend
              title={headings[category][0]}
              data={data}
              period={period}
              active={active}
              onActive={setActive}
            />
            <Breakdown
              title={headings[category][1]}
              groups={data.breakdown}
              unit={category === "bookings" ? "items" : category}
            />
          </div>
          <div className="overview-details">
            <LatestRecords
              category={category}
              period={period}
              rows={data.latest}
              workspaceHref={workspaceHref}
            />
            <ActivityGrid
              data={data}
              period={period}
              active={active}
              onActive={setActive}
            />
          </div>
        </>
      ) : result?.key === key ? (
        <Panel role="alert">
          Could not load overview.{" "}
          <Button variant="secondary" onClick={() => setRetry((n) => n + 1)}>
            Try again
          </Button>
        </Panel>
      ) : (
        <div role="status" className="overview-loading">
          <span className="sr-only">Loading {title.toLowerCase()}…</span>
          <div className="overview-charts" aria-hidden="true">
            <Panel />
            <Panel />
          </div>
          <div className="overview-details" aria-hidden="true">
            <Panel />
            <Panel />
          </div>
        </div>
      )}
    </div>
  );
}
