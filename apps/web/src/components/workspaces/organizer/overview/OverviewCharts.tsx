import { useId, useState } from "react";
import { Button, Icon, Panel } from "@event-management/ui";
import type {
  OrganizerOverviewData,
  OverviewQuery,
} from "@event-management/contracts/organizer-overview";
import { formatEnPh } from "../../../../lib/utils/formatting/dates";

type Period = OverviewQuery["period"];

type ChartProps = {
  data: OrganizerOverviewData;
  period: Period;
  active: number | null;
  onActive: (index: number | null) => void;
};

const units = { day: "Hourly", week: "Daily", month: "Daily", year: "Monthly" };

const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const format = (n: number) => n.toLocaleString("en-PH");

function label(period: Period, start: string, index: number) {
  if (period === "day")
    return (index % 12 || 12) + (index < 12 ? " AM" : " PM");

  const date = new Date(start + "T00:00:00Z");

  if (period === "year") {
    date.setUTCMonth(index);

    return formatEnPh(date, { month: "short", timeZone: "UTC" });
  }

  date.setUTCDate(date.getUTCDate() + index);

  if (period === "week") return weekdays[index] + " " + date.getUTCDate();

  return formatEnPh(date, { day: "numeric", month: "short", timeZone: "UTC" });
}

export function Trend({
  title,
  data: { values, start },
  period,
  active,
  onActive,
}: ChartProps & { title: string }) {
  const gradient = useId();

  const total = values.reduce((sum, n) => sum + n, 0);

  const peak = Math.max(...values);
  const highlight = active ?? (peak ? values.indexOf(peak) : null);
  const max = Math.max(1, Math.ceil(peak / 4)) * 4;

  const x = (i: number) => (i * 100) / (values.length - 1);

  const y = (n: number) => 100 - (n * 100) / max;

  let path = "M0 " + y(values[0]);

  for (let i = 1; i < values.length; i++) {
    const middle = (x(i - 1) + x(i)) / 2;
    path += ` C${middle} ${y(values[i - 1])} ${middle} ${y(values[i])} ${x(i)} ${y(values[i])}`;
  }

  const step = { day: 4, week: 1, month: 5, year: 1 }[period];
  function point(clientX: number, box: DOMRect) {
    const ratio = Math.max(0, Math.min(1, (clientX - box.left) / box.width));
    onActive(Math.round(ratio * (values.length - 1)));
  }

  return (
    <Panel as="section" className="overview-trend">
      <div className="overview-row">
        <h2>
          <Icon name="chart" />
          {title}
        </h2>
        <small>{units[period]}</small>
      </div>
      <strong aria-live="polite">{format(total)}</strong>
      <div
        className="overview-plot"
        onPointerMove={(e) =>
          point(e.clientX, e.currentTarget.getBoundingClientRect())
        }
        onPointerDown={(e) =>
          point(e.clientX, e.currentTarget.getBoundingClientRect())
        }
        onPointerLeave={() => onActive(null)}
      >
        {[0, 1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="overview-guide"
            style={{ bottom: i * 25 + "%" }}
          >
            <span>{format((max * i) / 4)}</span>
          </div>
        ))}
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          role="img"
          aria-label={
            title + " by time. Values available in the activity calendar."
          }
        >
          <defs>
            <linearGradient id={gradient} x2="0" y2="1">
              <stop stopColor="currentColor" stopOpacity=".38" />
              <stop offset="1" stopColor="currentColor" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d={path + " V100 H0 Z"} fill={`url(#${gradient})`} />
          <path
            d={path}
            fill="none"
            stroke="currentColor"
            strokeWidth="3"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        {values.map(
          (_, i) =>
            i % step === 0 && (
              <span
                className={
                  "overview-tick" +
                  (period === "year" && ![0, 3, 6, 9, 11].includes(i)
                    ? " overview-wide-tick"
                    : "")
                }
                key={i}
                style={{ left: x(i) + "%" }}
              >
                {period === "month"
                  ? i + 1
                  : period === "week"
                    ? weekdays[i]
                    : label(period, start, i)}
              </span>
            ),
        )}
        {highlight !== null && values[highlight] !== undefined && (
          <>
            <span
              className="overview-cursor"
              style={{
                left: x(highlight) + "%",
                top: y(values[highlight]) + "%",
              }}
            />
            <span
              className="overview-point"
              style={{
                top: y(values[highlight]) + "%",
                left: x(highlight) + "%",
              }}
            />
            <span
              className="overview-tip"
              style={{
                left: `clamp(57px,${x(highlight)}%,100% - 57px)`,
                top: y(values[highlight]) + "%",
              }}
            >
              {label(period, start, highlight)}{" "}
              <b>{format(values[highlight])}</b>
            </span>
          </>
        )}
      </div>
    </Panel>
  );
}

export function ActivityGrid({
  data: { values, start },
  period,
  active,
  onActive,
}: ChartProps) {
  const peak = Math.max(...values);

  const count = values.filter((n) => n > 0).length;

  const unit = period === "year" ? "month" : period === "day" ? "hour" : "day";
  const offset = (new Date(start + "T00:00:00Z").getUTCDay() + 6) % 7;

  return (
    <Panel as="section" className="overview-activity">
      <div className="overview-row">
        <h2>
          <Icon name="calendar" />
          {period === "week" ? "Weekly" : units[period]} activity
        </h2>
        <small>
          {active !== null ? (
            <>
              {label(period, start, active)} · {format(values[active])}
            </>
          ) : count ? (
            <>
              {count} active {unit}
              {count !== 1 && "s"}
            </>
          ) : (
            "No activity"
          )}
        </small>
      </div>
      <div className={"overview-grid overview-" + period}>
        {period === "month" &&
          weekdays.map((day) => <span key={day}>{day}</span>)}
        {values.map((n, i) => {
          const intensity = peak ? n / peak : 0;
          const time = label(period, start, i);

          return (
            <Button
              variant="plain"
              key={i}
              aria-label={time + ", " + format(n)}
              className={active === i ? "is-active" : ""}
              style={{
                gridColumnStart:
                  period === "month" && i === 0 ? offset + 1 : undefined,
                backgroundColor: n
                  ? `color-mix(in srgb, var(--overview-heat-high) ${intensity > 0.6 ? 60 + intensity * 40 : 12 + intensity * 42}%, var(--overview-heat-low))`
                  : undefined,
                color: !n
                  ? undefined
                  : intensity > 0.6
                    ? "var(--surface-base)"
                    : "var(--overview-heat-ink)",
              }}
              onPointerEnter={() => onActive(i)}
              onPointerLeave={() => onActive(null)}
              onFocus={() => onActive(i)}
              onBlur={() => onActive(null)}
              onClick={() => onActive(i)}
            >
              <span>
                {period === "month"
                  ? i + 1
                  : period === "week"
                    ? weekdays[i]
                    : time}
              </span>
              {period === "week" && <span>{time.split(" ")[1]}</span>}
              {(n > 0 || period === "week") && <b>{format(n)}</b>}
            </Button>
          );
        })}
      </div>
    </Panel>
  );
}

const palette = [
  "var(--overview-chart-1)",
  "var(--overview-chart-2)",
  "var(--overview-chart-3)",
  "var(--overview-chart-4)",
  "var(--overview-chart-5)",
  "var(--overview-chart-6)",
];

export function Breakdown({
  title,
  groups,
  unit,
}: {
  title: string;
  groups: OrganizerOverviewData["breakdown"];
  unit: string;
}) {
  const [selected, setSelected] = useState<number | null>(null);

  const total = groups.reduce((sum, item) => sum + item.count, 0);

  const item = groups[selected ?? 0];
  const share = item && total ? (item.count * 100) / total : 0;
  let offset = 0;

  return (
    <Panel as="section" className="overview-breakdown">
      <h2>
        <Icon name={unit === "events" ? "calendar" : "box"} />
        {title}
      </h2>
      <div className="overview-ring">
        <svg viewBox="0 0 100 100" aria-label={title}>
          {!total && (
            <circle
              cx="50"
              cy="50"
              r="40"
              fill="none"
              stroke="var(--overview-line)"
              strokeWidth="14"
            />
          )}
          {groups.map(({ name, count }, i) => {
            const length = (count * 100) / total;
            const position = offset;
            offset += length;

            return (
              <circle
                key={name}
                tabIndex={0}
                role="button"
                aria-label={name + ", " + format(count)}
                cx="50"
                cy="50"
                r="40"
                pathLength="100"
                fill="none"
                stroke={palette[i % palette.length]}
                strokeWidth={i === selected ? 18 : 15}
                strokeDasharray={`${length - (groups.length === 1 ? 0 : Math.min(1.15, length * 0.1))} 100`}
                strokeDashoffset={-position}
                transform="rotate(-90 50 50)"
                onPointerEnter={() => setSelected(i)}
                onPointerLeave={() => setSelected(null)}
                onFocus={() => setSelected(i)}
                onBlur={() => setSelected(null)}
                onClick={() => setSelected(i)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setSelected(i);
                  }

                  if (e.key === "Escape") setSelected(null);
                }}
              />
            );
          })}
        </svg>
        <div aria-live="polite">
          <strong>{format(selected === null ? total : item.count)}</strong>
          {selected !== null
            ? "of " + format(total)
            : total === 1
              ? unit.slice(0, -1)
              : unit}
        </div>
      </div>
      <div className="overview-name" aria-live="polite">
        {item ? (
          <>
            <span
              style={{
                backgroundColor: palette[(selected ?? 0) % palette.length],
              }}
            />
            <b title={item.name}>{item.name}</b>
            <span>
              {share < 1
                ? "<1"
                : share > 99 && share < 100
                  ? ">99"
                  : Math.round(share)}
              %
            </span>
          </>
        ) : (
          "No " + title.toLowerCase()
        )}
      </div>
    </Panel>
  );
}
