import type { ReactNode, SubmitEvent } from "react";
import { Badge, Button, Icon, Input, Textarea } from "@event-management/ui";
import {
  INQUIRY_WORKFLOW_LIMITS as limits,
  inquiryDayCheckGroups,
  type InquiryCheck,
  type InquiryWorkflow,
} from "@event-management/contracts/inquiry-workflow";
import {
  formatClockTime,
  formatEnPh,
  formatEnPhDateTime,
} from "../../../../lib/utils/formatting/dates";
import {
  bookingHoursLabel,
  formatBudget,
} from "../../../../lib/utils/formatting/money";
import { firstName } from "../../../../lib/utils/formatting/name";

export const checkTitles = {
  date_and_crew: "Date and crew",
  venue_and_setup: "Venue and setup",
  services: "Services",
  budget: "Budget",
} as const;

const questions = {
  date_and_crew: "Is the crew available?",
  venue_and_setup:
    "Is the venue available and can the team complete the setup?",
  services: "Can you deliver the assigned services for the agreed hours?",
  budget: "Does the plan work within the booking budget?",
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
    case "Start":
    case "End":
    case "Start time":
    case "End time":
      return formatClockTime(text);
    case "Time":
      return text.replace(/^\d{2}:\d{2}(?=\s|$)/, formatClockTime);
    case "Date":
    case "End date":
      return displayDate(text).replace(
        /\((\d{2}:\d{2})–(\d{2}:\d{2})\)/g,
        (_, start, end) =>
          `(${formatClockTime(start)}–${formatClockTime(end)})`,
      );
    default:
      return text;
  }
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

type PlannedDay = InquiryWorkflow["days"][number];

export type CheckTarget = Pick<InquiryCheck, "dayId" | "group">;

export function planningCheck(
  state: InquiryWorkflow,
  { dayId, group }: CheckTarget,
): InquiryCheck {
  return (
    state.checks.find(
      (check) => check.group === group && check.dayId === dayId,
    ) ?? {
      group,
      dayId,
      status: "unchecked",
      note: null,
      checkedAt: null,
      checkedBy: null,
      stale: false,
      scope: [],
    }
  );
}

const dayStatuses = {
  requested: "Planned",
  scheduled: "Scheduled",
  postponed: "Postponed",
  moved: "Moved",
  cancelled: "Cancelled",
} as const;

function dayTime(day: PlannedDay, zone: string) {
  const clock = (instant: string) =>
    formatEnPh(new Date(instant), {
      timeZone: zone,
      timeStyle: "short",
      hour12: true,
    });

  const start = day.startsAt ? clock(day.startsAt) : null;
  const end = day.endsAt ? clock(day.endsAt) : null;
  const endDate =
    day.endDate && day.endDate !== day.date ? displayDate(day.endDate) : null;

  if (start && end) return `${start} – ${end}${endDate ? ` · ${endDate}` : ""}`;

  if (start) return `Starts ${start} · End time needed`;

  if (end)
    return `Ends ${end}${endDate ? ` · ${endDate}` : ""} · Start time needed`;

  return "Time not set";
}

function CheckRow({
  check,
  pending,
  onReview,
  detail,
}: {
  check: InquiryCheck;
  pending: boolean;
  onReview: (target: CheckTarget) => void;
  detail?: string;
}) {
  const { group, dayId, stale, status, note } = check;
  const result = stale ? "stale" : status;

  return (
    <li>
      <Button
        variant="plain"
        className="planning-row"
        data-state={result}
        disabled={pending}
        onClick={() => onReview({ dayId, group })}
      >
        <span className="planning-symbol">
          {result === "works" && <Icon name="check" size={14} />}
          {(result === "issue" || result === "stale") && (
            <Icon name="alert" size={19} />
          )}
        </span>
        <span>
          <strong>{checkTitles[group]}</strong>
          {detail && <small>{detail}</small>}
          {result === "issue" && note && <small>{note}</small>}
        </span>
        <span className="planning-result">{results[result]}</span>
      </Button>
    </li>
  );
}

export type DayCommand =
  | { kind: "add" }
  | { kind: "edit" | "move" | "remove" | "postpone" | "cancel"; dayId: string }
  | { kind: "cancel-booking" };

export function EventChecks({
  state,
  contactName,
  datePreference,
  dateFlexible,
  pending,
  canEditDays,
  canManageConfirmed,
  onReview,
  onDayCommand,
  onChangeDates,
  feedback,
}: {
  state: InquiryWorkflow;
  contactName?: string;
  datePreference?: string | null;
  dateFlexible?: boolean;
  pending: boolean;
  canEditDays: boolean;
  canManageConfirmed: boolean;
  onReview: (target: CheckTarget) => void;
  onDayCommand: (command: DayCommand) => void;
  onChangeDates: (alternatives: boolean) => void;
  feedback: ReactNode;
}) {
  const scope = state.resolvedDetails;
  const preferredDate =
    datePreference?.trim() || (dateFlexible ? "Flexible date" : null);
  const budget = scope.budget ? formatBudget(scope.budget) : "Budget not set";
  const budgetCheck = planningCheck(state, { dayId: null, group: "budget" });

  const includesHistory = state.days.some(
    ({ status }) => status === "moved" || status === "cancelled",
  );

  function renderDay(day: PlannedDay) {
    const date = displayDate(day.date);
    const requested = day.status === "requested";
    const canChange =
      canManageConfirmed &&
      (day.status === "scheduled" || day.status === "postponed");

    const checks = inquiryDayCheckGroups.map((group) =>
      planningCheck(state, { dayId: day.id, group }),
    );

    const showSavedChecks =
      !requested && checks.some(({ checkedAt }) => checkedAt);

    const ready = checks.filter(
      ({ stale, status }) => status === "works" && !stale,
    ).length;

    const replacement = state.days.find(
      ({ id }) => id === day.replacementEventDayId,
    );

    return (
      <li key={day.id} className="planning-day">
        <div className="planning-day-heading">
          <h3>
            <time dateTime={day.date}>{date}</time>
          </h3>
          {requested ? (
            <Badge
              tone={
                ready === checks.length && day.startsAt && day.endsAt
                  ? "success"
                  : "neutral"
              }
            >
              {ready} of {checks.length} checks ready
            </Badge>
          ) : (
            <Badge tone={day.status === "scheduled" ? "success" : "neutral"}>
              {dayStatuses[day.status]}
            </Badge>
          )}
        </div>
        <dl className="planning-day-facts">
          <div>
            <dt>Time</dt>
            <dd>{dayTime(day, state.bookingTimeZone)}</dd>
          </div>
          <div>
            <dt>Venue</dt>
            <dd>{day.venueName || day.venueDetails || "Venue not set"}</dd>
          </div>
          {day.venueName && day.venueDetails && (
            <div>
              <dt>Location</dt>
              <dd>{day.venueDetails}</dd>
            </div>
          )}
          {day.setup && (
            <div>
              <dt>Setup</dt>
              <dd>{day.setup}</dd>
            </div>
          )}
          <div>
            <dt>Services</dt>
            <dd>
              {day.services.length
                ? day.services
                    .map(({ name, hours }) =>
                      hours == null
                        ? name
                        : `${name} (${bookingHoursLabel(hours)})`,
                    )
                    .join(", ")
                : "No services assigned"}
            </dd>
          </div>
          {replacement && (
            <div>
              <dt>Moved to</dt>
              <dd>{displayDate(replacement.date)}</dd>
            </div>
          )}
        </dl>
        {requested && (
          <ul aria-label={`Checks for ${date}`}>
            {checks.map((check) => (
              <CheckRow
                key={check.group}
                check={check}
                pending={pending}
                onReview={onReview}
              />
            ))}
          </ul>
        )}
        {showSavedChecks && (
          <details>
            <summary>Recorded day checks</summary>
            <ul aria-label={`Recorded checks for ${date}`}>
              {checks.map((check) => (
                <CheckRow
                  key={check.group}
                  check={check}
                  pending={pending}
                  onReview={onReview}
                />
              ))}
            </ul>
          </details>
        )}
        {((requested && canEditDays) || canChange) && (
          <div className="inquiry-workflow-actions">
            {requested ? (
              <>
                <Button
                  size="small"
                  variant="secondary"
                  disabled={pending}
                  onClick={() => onDayCommand({ kind: "edit", dayId: day.id })}
                >
                  Edit day
                </Button>
                <Button
                  size="small"
                  variant="light"
                  disabled={pending}
                  onClick={() =>
                    onDayCommand({ kind: "remove", dayId: day.id })
                  }
                >
                  Remove day
                </Button>
              </>
            ) : (
              <>
                <Button
                  size="small"
                  variant="secondary"
                  disabled={pending}
                  onClick={() => onDayCommand({ kind: "move", dayId: day.id })}
                >
                  Move day
                </Button>
                {day.status === "scheduled" && (
                  <Button
                    size="small"
                    variant="light"
                    disabled={pending}
                    onClick={() =>
                      onDayCommand({ kind: "postpone", dayId: day.id })
                    }
                  >
                    Postpone day
                  </Button>
                )}
                <Button
                  size="small"
                  variant="light"
                  disabled={pending}
                  onClick={() =>
                    onDayCommand({ kind: "cancel", dayId: day.id })
                  }
                >
                  Cancel day
                </Button>
              </>
            )}
          </div>
        )}
      </li>
    );
  }

  return (
    <>
      <section className="planning-checks">
        <header>
          <h2>Event days</h2>
          {canEditDays && (
            <Button
              size="small"
              disabled={pending}
              onClick={() => onDayCommand({ kind: "add" })}
            >
              Add day
            </Button>
          )}
        </header>
        {state.days.length === 0 && (
          <p className="inquiry-secondary">No event days planned.</p>
        )}
        {!state.terminalState &&
          (state.days.length > 1 || state.datesAreAlternatives) && (
            <div className="planning-date-options">
              <p>
                {state.datesAreAlternatives
                  ? "Date alternatives"
                  : "All days are planned together"}
              </p>
              {state.datesAreAlternatives && (
                <p>
                  Remove dates you are no longer considering, or keep all
                  remaining days before sending the quotation.
                </p>
              )}
              {canEditDays && (
                <Button
                  size="small"
                  variant="secondary"
                  disabled={pending}
                  onClick={() => onChangeDates(!state.datesAreAlternatives)}
                >
                  {state.datesAreAlternatives
                    ? state.days.length > 1
                      ? "Keep all days together"
                      : "Resolve date alternatives"
                    : "Mark as date alternatives"}
                </Button>
              )}
            </div>
          )}
        {feedback}
        <ul className="planning-days">
          {state.days
            .filter(
              ({ status }) => status !== "moved" && status !== "cancelled",
            )
            .map(renderDay)}
        </ul>
        {includesHistory && (
          <details className="planning-day-history">
            <summary>Moved and cancelled days</summary>
            <ul className="planning-days">
              {state.days
                .filter(
                  ({ status }) => status === "moved" || status === "cancelled",
                )
                .map(renderDay)}
            </ul>
          </details>
        )}
      </section>
      {(!state.terminalState || budgetCheck.checkedAt) && (
        <section className="planning-checks">
          <header>
            <h2>Booking budget</h2>
          </header>
          <ul>
            <CheckRow
              check={budgetCheck}
              pending={pending}
              onReview={onReview}
              detail={budget}
            />
          </ul>
        </section>
      )}
      {(preferredDate || state.servicePreferences.length > 0 || scope.venue) &&
        !state.terminalState && (
          <section className="planning-checks">
            <header>
              <h2>Customer preferences</h2>
            </header>
            <dl className="planning-day-facts">
              {preferredDate && (
                <div>
                  <dt>Dates</dt>
                  <dd>{preferredDate}</dd>
                </div>
              )}
              {scope.venue && (
                <div>
                  <dt>Venue</dt>
                  <dd>{scope.venue}</dd>
                </div>
              )}
              {state.servicePreferences.length > 0 && (
                <div>
                  <dt>Services</dt>
                  <dd>
                    {state.servicePreferences
                      .map(({ name }) => name)
                      .join(", ")}
                  </dd>
                </div>
              )}
            </dl>
          </section>
        )}
      {canManageConfirmed && (
        <section className="planning-checks">
          <header>
            <h2>Whole booking</h2>
          </header>
          <Button
            size="small"
            variant="secondary"
            disabled={pending}
            onClick={() => onDayCommand({ kind: "cancel-booking" })}
          >
            Cancel booking
          </Button>
        </section>
      )}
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
  readOnly,
  onBack,
  onSubmit,
  children,
}: {
  check: InquiryWorkflow["checks"][number];
  state: InquiryWorkflow;
  pending: boolean;
  readOnly: boolean;
  onBack: () => void;
  onSubmit: (event: SubmitEvent<HTMLFormElement>) => void;
  children: ReactNode;
}) {
  const { group, dayId, scope, note, checkedAt, status, stale } = check;

  const day = state.days.find(({ id }) => id === dayId);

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
      <h2>{checkTitles[group]}</h2>
      {day && <p className="inquiry-secondary">{displayDate(day.date)}</p>}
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
      {readOnly ? (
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
