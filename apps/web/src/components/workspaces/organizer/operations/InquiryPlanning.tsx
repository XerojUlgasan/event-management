import type { ReactNode, SubmitEvent } from "react";
import { Button, Icon, Input, Textarea } from "@event-management/ui";
import {
  INQUIRY_WORKFLOW_LIMITS as limits,
  type InquiryCheck,
  type InquiryCheckGroup,
  type InquiryWorkflow,
} from "@event-management/contracts/inquiry-workflow";
import {
  formatClockTime,
  formatEnPh,
  formatEnPhDateTime,
} from "../../../../lib/utils/formatting/dates";
import { formatBudget } from "../../../../lib/utils/formatting/money";
import { firstName } from "../../../../lib/utils/formatting/name";

const titles = {
  date_and_crew: "Date and crew",
  venue_and_setup: "Venue and setup",
  services_and_budget: "Services and budget",
} as const;

const questions = {
  date_and_crew: "Is the crew available?",
  venue_and_setup: "Can the team set up on time?",
  services_and_budget: "Can we provide these services within budget?",
};

const results = {
  works: "Ready",
  issue: "Issue",
  unchecked: "Pending",
  stale: "Review needed",
};

const answers = [
  ["works", "Yes"],
  ["issue", "No"],
  ["unchecked", "Not sure"],
] as const;

function displayDate(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? formatEnPh(new Date(value), { timeZone: "UTC", dateStyle: "long" })
    : value;
}

export function formatWorkflowValue(
  label: string,
  value: string | number | null | undefined,
) {
  const text = String(value ?? "Not provided");

  switch (label) {
    case "Budget":
      return formatBudget(text);
    case "Start time":
    case "End time":
      return formatClockTime(text);
    case "Time":
      return text.replace(/^\d{2}:\d{2}(?=\s|$)/, formatClockTime);
    case "Date":
      return displayDate(text).replace(
        /\((\d{2}:\d{2})–(\d{2}:\d{2})\)/g,
        (_, start, end) =>
          `(${formatClockTime(start)}–${formatClockTime(end)})`,
      );
    default:
      return text;
  }
}

function summaries(state: InquiryWorkflow) {
  const scope = state.resolvedDetails;

  const dateCheck = state.checks.find(
    (check) => check.group === "date_and_crew",
  );

  const dates = dateCheck?.stale ? dateCheck.currentScope : dateCheck?.scope;

  const date =
    dates?.find((item) => item.label === "Date")?.value ?? scope.eventDate;

  const hours =
    scope.startTime &&
    [
      formatClockTime(scope.startTime),
      scope.endTime && formatClockTime(scope.endTime),
    ]
      .filter(Boolean)
      .join("–");

  return {
    date_and_crew:
      [
        date && date !== "Not provided" && formatWorkflowValue("Date", date),
        !date?.includes("(") && hours,
      ]
        .filter(Boolean)
        .join(" · ") || "Date not set",
    venue_and_setup: scope.venue || "Venue not set",
    services_and_budget:
      [
        scope.guestCount &&
          `${scope.guestCount} ${scope.guestCount === 1 ? "guest" : "guests"}`,
        scope.budget && formatBudget(scope.budget),
      ]
        .filter(Boolean)
        .join(" · ") ||
      scope.packageName ||
      "Budget not set",
  };
}

function ComingUp({
  state,
  contactName,
}: {
  state: InquiryWorkflow;
  contactName?: string;
}) {
  const { followUp, consultations } = state;
  const client = contactName?.trim() ? ` with ${firstName(contactName)}` : "";
  const items = [];

  if (followUp)
    items.push({
      id: "follow-up",
      date: followUp.dueOn,
      title: "Follow up",
      detail: followUp.action,
    });

  for (const { id, status, date, kind, time, timeZone } of consultations) {
    if (status !== "scheduled") continue;

    items.push({
      id,
      date,
      title: kind === "call" ? "Video call" : "Site visit",
      detail: `${formatClockTime(time)} · ${timeZone === "Asia/Manila" ? "Manila time" : timeZone}`,
    });
  }

  if (!items.length) return null;

  items.sort((a, b) =>
    a.date && b.date
      ? a.date.localeCompare(b.date)
      : Number(!a.date) - Number(!b.date),
  );

  return (
    <section className="planning-upcoming">
      <h2>Coming up</h2>
      <ul>
        {items.map(({ id, date, title, detail }) => (
          <li key={id}>
            {date ? (
              <time dateTime={date} aria-label={displayDate(date)}>
                <span>
                  {formatEnPh(new Date(date), {
                    timeZone: "UTC",
                    month: "short",
                  })}
                </span>
                {Number(date.slice(-2))}
              </time>
            ) : (
              <span className="planning-undated">No date</span>
            )}
            <div>
              <strong>
                {title}
                {client}
              </strong>
              <small>{detail}</small>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function EventChecks({
  state,
  contactName,
  pending,
  onReview,
}: {
  state: InquiryWorkflow;
  contactName?: string;
  pending: boolean;
  onReview: (group: InquiryCheckGroup) => void;
}) {
  const remaining = state.checks.filter(
    (check) => check.stale || check.status === "unchecked",
  );

  const next = remaining[0];
  const facts = summaries(state);

  return (
    <>
      <section className="planning-checks">
        <header>
          <h2>Event checks</h2>
          <span>
            {state.checks.length - remaining.length} of {state.checks.length}{" "}
            checked
          </span>
        </header>
        <ul>
          {state.checks.map(({ group, stale, status, note }) => {
            const result = stale ? "stale" : status;

            return (
              <li key={group}>
                <Button
                  variant="plain"
                  className="planning-row"
                  data-state={result}
                  disabled={pending}
                  onClick={() => onReview(group)}
                >
                  <span className="planning-symbol">
                    {result === "works" ? (
                      <Icon name="check" size={14} />
                    ) : result === "issue" || result === "stale" ? (
                      <Icon name="alert" size={19} />
                    ) : null}
                  </span>
                  <span>
                    <strong>{titles[group]}</strong>
                    <small>{facts[group]}</small>
                    {result === "issue" && note && <small>{note}</small>}
                  </span>
                  <span className="planning-result">{results[result]}</span>
                </Button>
              </li>
            );
          })}
        </ul>
        {next && !state.terminalState && (
          <Button
            className="planning-next"
            disabled={pending}
            onClick={() => onReview(next.group)}
          >
            Review {titles[next.group].toLowerCase()}{" "}
            <Icon name="arrow" size={18} />
          </Button>
        )}
      </section>
      <ComingUp state={state} contactName={contactName} />
    </>
  );
}

const fieldIcons = {
  Date: "calendar",
  "Date preference": "calendar",
  "Start time": "clock",
  "End time": "clock",
  "Time zone": "clock",
  "Setup window": "clock",
  Venue: "location",
  Guests: "users",
  Package: "box",
  Budget: "bank",
} as const;

function Facts({ items }: { items: InquiryCheck["scope"] }) {
  const provided = items.filter((item) => item.value !== "Not provided");

  return (
    <dl className="planning-facts">
      {(provided.length ? provided : items).map(({ label, value }, i) => (
        <div key={i}>
          <dt>
            <Icon
              name={fieldIcons[label as keyof typeof fieldIcons] ?? "clipboard"}
              size={17}
            />
            {label}
          </dt>
          <dd>{formatWorkflowValue(label, value)}</dd>
        </div>
      ))}
    </dl>
  );
}

export function CheckReview({
  check,
  state,
  pending,
  onBack,
  onSubmit,
  children,
}: {
  check: InquiryWorkflow["checks"][number];
  state: InquiryWorkflow;
  pending: boolean;
  onBack: () => void;
  onSubmit: (event: SubmitEvent<HTMLFormElement>) => void;
  children: ReactNode;
}) {
  const { group, scope, note, checkedAt, status, stale } = check;

  return (
    <section className="planning-review">
      <Button
        variant="plain"
        className="planning-return"
        disabled={pending}
        onClick={onBack}
      >
        <Icon name="chevron" size={16} />
        Back to planning
      </Button>
      <h2>{titles[group]}</h2>
      {checkedAt && !stale && (
        <p className="inquiry-secondary">
          {status === "unchecked"
            ? "Last updated"
            : `${results[status]} · Checked`}{" "}
          {formatEnPhDateTime(new Date(checkedAt), state.timeZone)}
        </p>
      )}
      {stale && <p>Details changed. Review this check again.</p>}
      {stale ? (
        <>
          {check.currentScope ? (
            <Facts items={check.currentScope} />
          ) : (
            <p>See Overview for the current details.</p>
          )}
          <details>
            <summary>Previous check details</summary>
            <p>
              {results[status]}
              {checkedAt &&
                ` · Checked ${formatEnPhDateTime(new Date(checkedAt), state.timeZone)}`}
            </p>
            <Facts items={scope} />
          </details>
        </>
      ) : (
        <Facts items={scope} />
      )}
      {state.terminalState ? (
        note && <p>{note}</p>
      ) : (
        <form onSubmit={onSubmit}>
          <fieldset disabled={pending}>
            <legend>{questions[group]}</legend>
            <div className="planning-answers">
              {answers.map(([answer, label]) => (
                <label key={answer}>
                  <Input
                    variant="plain"
                    type="radio"
                    name="status"
                    value={answer}
                    defaultChecked={answer === (stale ? "unchecked" : status)}
                  />
                  {label}
                </label>
              ))}
            </div>
          </fieldset>
          <label className="planning-note">
            Private team note <span>Optional</span>
            <Textarea
              name="note"
              rows={3}
              placeholder="What should the team know?"
              maxLength={limits.staffNote}
              defaultValue={note ?? ""}
              disabled={pending}
            />
          </label>
          {children}
          <Button type="submit" pending={pending}>
            Save check
          </Button>
        </form>
      )}
    </section>
  );
}
