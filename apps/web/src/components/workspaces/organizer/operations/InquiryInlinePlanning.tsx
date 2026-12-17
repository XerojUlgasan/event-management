import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Badge,
  Button,
  CatalogThumbnail,
  FormField,
  Icon,
  Input,
} from "@event-management/ui";
import type { InquiryCatalogItem } from "@event-management/contracts/inquiry-desk";
import {
  eventDayPlanSchema,
  type EventDayPlan,
  type InquiryWorkflow,
  type InquiryWorkflowAction,
} from "@event-management/contracts/inquiry-workflow";
import { MAX_CATALOG_SEARCH_LENGTH } from "@event-management/contracts/limits/catalog";
import { MAX_BOOKING_ADDON_HOURS } from "@event-management/contracts/limits/booking-requests";
import { getInquiryCatalog } from "../../../../lib/data/booking-requests/organizer-operations";
import { catalogMediaSrc } from "../../../../lib/data/catalog/media";
import {
  localInput,
  zonedInstant,
} from "../../../../lib/utils/event-days/event-day-time";
import {
  formatClockTime,
  formatEnPh,
} from "../../../../lib/utils/formatting/dates";
import { InquiryCatalogDialog } from "./InquiryCatalogDialog";
import { formatWorkflowValue, type DayCommand } from "./InquiryPlanning";
import "../../../../styles/workspaces/organizer/inquiry-inline-planning.css";

type Day = InquiryWorkflow["days"][number];

type Service = NonNullable<EventDayPlan["services"]>[number];

type Venue = Pick<EventDayPlan, "venueId" | "venueName" | "venueDetails">;

type Clocks = { start: string; end: string };

type DayFields = Partial<Clocks> & {
  venue?: Venue;
  services?: Record<string, Service | null>;
};

type Draft = { fields: DayFields; failed?: boolean };

type SaveDay = Extract<InquiryWorkflowAction, { kind: "save_day" }>;

type Save = (action: InquiryWorkflowAction) => Promise<boolean | undefined>;

const checkLabels = {
  date_and_crew: "Crew available",
  venue_and_setup: "Venue available",
  services: "Services can be delivered",
};

const dayStatuses = {
  requested: "Planned",
  scheduled: "Scheduled",
  postponed: "Postponed",
  moved: "Moved",
  cancelled: "Cancelled",
} as const;

const durations = [2, 3, 4, 6];

const quickTimes = {
  start: ["09:00", "12:00", "15:00", "18:00"],
  end: ["12:00", "15:00", "18:00", "21:00"],
};

const validClock = (value: string) => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);

const isPastDay = ({ status }: Day) =>
  status === "moved" || status === "cancelled";

const dateLabel = (date: string) =>
  formatEnPh(new Date(date), { timeZone: "UTC", dateStyle: "long" });

function readClocks(day: Day, zone: string): Clocks {
  return {
    start: localInput(day.startsAt, zone).slice(11),
    end: localInput(day.endsAt, zone).slice(11),
  };
}

function followingDate(date: string) {
  const next = new Date(date);
  next.setUTCDate(next.getUTCDate() + 1);

  return next.toISOString().slice(0, 10);
}

function readInstant(
  date: string,
  clock: string,
  zone: string,
  saved: string | null,
) {
  if (!clock) return null;

  const input = `${date}T${clock}`;

  return saved && localInput(saved, zone) === input
    ? saved
    : zonedInstant(input, zone);
}

function resolveTimes(day: Day, zone: string, fields: DayFields) {
  if (fields.start === undefined && fields.end === undefined)
    return { startsAt: day.startsAt, endsAt: day.endsAt };

  const { start, end } = { ...readClocks(day, zone), ...fields };

  if (start && start === end)
    throw new Error("Start and end times must differ.");

  const endDate =
    start && end && end < start
      ? followingDate(day.date)
      : fields.end === undefined
        ? (day.endDate ?? day.date)
        : day.date;

  const startsAt = readInstant(day.date, start, zone, day.startsAt);
  const endsAt = readInstant(endDate, end, zone, day.endsAt);

  if (startsAt && endsAt && Date.parse(endsAt) <= Date.parse(startsAt))
    throw new Error("End time must be after start time.");

  return { startsAt, endsAt };
}

function serviceKey(service: Service) {
  return service.serviceId ?? `custom:${service.name.trim().toLowerCase()}`;
}

function dayServices(day: Day, changes?: DayFields["services"]) {
  if (!changes) return day.services;

  const services = new Map<string, Service>(
    day.services.map((service) => [serviceKey(service), service]),
  );

  for (const [key, service] of Object.entries(changes)) {
    if (!service) services.delete(key);
    else services.set(key, service);
  }

  return [...services.values()];
}

function dayPlan(day: Day, zone: string, fields: DayFields): EventDayPlan {
  const venue = fields.venue ?? day;

  const services = dayServices(day, fields.services).map(
    ({ id, serviceId, name, hours, notes, ...service }) => ({
      id,
      serviceId,
      name,
      hours,
      notes,
      ...("preferenceId" in service && { preferenceId: service.preferenceId }),
    }),
  );

  return {
    date: day.date,
    ...resolveTimes(day, zone, fields),
    venueId: venue.venueId,
    venueName: venue.venueName,
    venueDetails: venue.venueDetails,
    setup: day.setup,
    services,
  };
}

function validateDraft(day: Day, zone: string, fields: DayFields) {
  try {
    const result = eventDayPlanSchema.safeParse(dayPlan(day, zone, fields));

    return result.success
      ? { plan: result.data }
      : { error: result.error.issues[0]?.message ?? "Check the day details." };
  } catch (cause) {
    return {
      error:
        cause instanceof Error ? cause.message : "Enter valid event times.",
    };
  }
}

function endAfter(start: string, hours: number) {
  const [hour, minute] = start.split(":");

  return `${String((Number(hour) + hours) % 24).padStart(2, "0")}:${minute}`;
}

type Write = {
  dayId: string;
  fields: DayFields;
  workflow: InquiryWorkflow;
  saved?: true;
};

function useDayDrafts(state: InquiryWorkflow, pending: boolean, onSave: Save) {
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [write, setWrite] = useState<Write>();

  const next = useMemo(() => {
    if (!state.canManageDays || state.terminalState) return;

    for (const day of state.days) {
      const draft = drafts[day.id];

      if (!draft || draft.failed || day.status !== "requested") continue;

      const { plan } = validateDraft(day, state.bookingTimeZone, draft.fields);

      if (plan) return { dayId: day.id, fields: draft.fields, plan };
    }
  }, [drafts, state]);

  function edit(dayId: string, fields: DayFields) {
    setDrafts((current) => ({
      ...current,
      [dayId]: { fields: { ...current[dayId]?.fields, ...fields } },
    }));
  }

  useEffect(() => {
    if (write) {
      if (!write.saved || state === write.workflow) return;

      // Clear only the fields sent by this write. Later edits rebase on the
      // caller's refreshed workflow, including server-assigned service IDs.
      setDrafts((current) => {
        const next = { ...current };
        const fields = { ...current[write.dayId]?.fields };

        for (const key of Object.keys(write.fields) as (keyof DayFields)[]) {
          if (fields[key] === write.fields[key]) delete fields[key];
        }

        if (Object.keys(fields).length) next[write.dayId] = { fields };
        else delete next[write.dayId];

        return next;
      });
      setWrite(undefined);

      return;
    }

    if (pending || !next) return;

    const timer = setTimeout(() => {
      const ticket = {
        dayId: next.dayId,
        fields: next.fields,
        workflow: state,
      };
      const action: SaveDay = {
        kind: "save_day",
        dayId: next.dayId,
        day: next.plan,
      };

      setWrite(ticket);

      async function save() {
        try {
          if (await onSave(action)) {
            setWrite({ ...ticket, saved: true });

            return;
          }
        } catch {
          // Keep the draft and let the organizer retry.
        }

        setDrafts((current) => ({
          ...current,
          [ticket.dayId]: {
            fields: current[ticket.dayId].fields,
            failed: true,
          },
        }));
        setWrite(undefined);
      }

      void save();
    }, 250);

    return () => clearTimeout(timer);
  }, [next, onSave, pending, state, write]);

  return { drafts, edit, saving: !!(next || write) };
}

function ServiceHours({
  service,
  onChange,
}: {
  service: Service;
  onChange: (hours: number | null) => void;
}) {
  const [value, setValue] = useState(
    service.hours == null ? "" : String(service.hours),
  );
  const [error, setError] = useState<string>();

  useEffect(() => {
    setValue(service.hours == null ? "" : String(service.hours));
    setError(undefined);
  }, [service.hours]);

  function commit() {
    if (value === "") {
      setError(undefined);

      if (service.hours !== null) onChange(null);

      return;
    }

    const hours = Number(value);

    if (
      !Number.isInteger(hours) ||
      hours < 1 ||
      hours > MAX_BOOKING_ADDON_HOURS
    ) {
      setError(
        `Enter whole hours from 1 to ${MAX_BOOKING_ADDON_HOURS}, or leave blank.`,
      );

      return;
    }

    setError(undefined);

    if (hours !== service.hours) onChange(hours);
  }

  return (
    <FormField
      label={`Hours for ${service.name}`}
      error={error}
      className="inquiry-inline-service-hours"
    >
      {(props) => (
        <Input
          {...props}
          type="number"
          min="1"
          max={MAX_BOOKING_ADDON_HOURS}
          step="1"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
          }}
        />
      )}
    </FormField>
  );
}

function ClockField({
  field,
  value,
  readOnly,
  error,
  onChange,
}: {
  field: keyof Clocks;
  value: string;
  readOnly: boolean;
  error?: string;
  onChange: (value: string) => void;
}) {
  const label = field === "start" ? "Start time" : "End time";

  return (
    <div className="inquiry-inline-clock">
      <FormField label={label} error={error}>
        {(props) => (
          <Input
            {...props}
            type="time"
            name={field}
            autoComplete="off"
            value={value}
            readOnly={readOnly}
            onChange={(event) => onChange(event.currentTarget.value)}
          />
        )}
      </FormField>
      {!readOnly && (
        <div
          className="inquiry-inline-options"
          role="group"
          aria-label={`Quick ${label.toLowerCase()}`}
        >
          {quickTimes[field].map((time) => (
            <Button
              key={time}
              size="small"
              variant="secondary"
              aria-pressed={time === value}
              onClick={() => onChange(time)}
            >
              {formatClockTime(time)}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}

function CatalogExamples({
  organizerId,
  inquiryId,
  kind,
}: {
  organizerId: string;
  inquiryId: string;
  kind: "venue" | "service";
}) {
  const [photos, setPhotos] = useState<string[]>([]);

  useEffect(() => {
    let active = true;
    getInquiryCatalog(organizerId, inquiryId, kind, "").then(
      ({ items }) => {
        if (active)
          setPhotos(
            items
              .flatMap(({ photoUrl }) => (photoUrl ? [photoUrl] : []))
              .slice(0, 2),
          );
      },
      () => undefined,
    );

    return () => {
      active = false;
    };
  }, [organizerId, inquiryId, kind]);

  return (
    <span className="inquiry-inline-examples" aria-hidden="true">
      {photos.map((photo, index) => (
        <CatalogThumbnail key={index} src={catalogMediaSrc(photo)} />
      ))}
    </span>
  );
}

function SelectionPhoto({
  organizerId,
  inquiryId,
  id,
  kind,
  name,
  item,
}: {
  organizerId: string;
  inquiryId: string;
  id: string | null;
  kind: "venue" | "service";
  name: string;
  item?: InquiryCatalogItem;
}) {
  const [resolved, setResolved] = useState<InquiryCatalogItem>();

  useEffect(() => {
    if (!id || item) return;

    let active = true;
    getInquiryCatalog(
      organizerId,
      inquiryId,
      kind,
      name.slice(0, MAX_CATALOG_SEARCH_LENGTH),
    ).then(
      ({ items }) => {
        if (active) setResolved(items.find((entry) => entry.id === id));
      },
      () => undefined,
    );

    return () => {
      active = false;
    };
  }, [id, inquiryId, item, kind, name, organizerId]);

  const photo =
    item?.photoUrl ?? (resolved?.id === id ? resolved?.photoUrl : null);

  return <CatalogThumbnail src={photo && catalogMediaSrc(photo)} />;
}

export function InquiryInlinePlanning({
  state,
  organizerId,
  inquiryId,
  selectedDayId,
  onSelectDay,
  dateFlexible,
  datePreference,
  pending,
  feedback,
  onDayCommand,
  onSave,
  onChangeDates,
  onSavingChange,
}: {
  state: InquiryWorkflow;
  organizerId: string;
  inquiryId: string;
  selectedDayId?: string;
  onSelectDay: (dayId: string) => void;
  dateFlexible?: boolean;
  datePreference?: string | null;
  pending: boolean;
  feedback?: ReactNode;
  onDayCommand: (command: DayCommand) => void;
  onSave: (action: InquiryWorkflowAction) => Promise<boolean | undefined>;
  onChangeDates: (datesAreAlternatives: boolean) => void;
  onSavingChange?: (saving: boolean) => void;
}) {
  const checklistId = useId();
  const editorId = useId();
  const [checking, setChecking] = useState(false);
  const [checkErrorDay, setCheckErrorDay] = useState<string>();
  const { drafts, edit, saving } = useDayDrafts(
    state,
    pending || checking,
    onSave,
  );
  const [picker, setPicker] = useState<{
    dayId: string;
    kind: "venue" | "service";
  }>();
  const [catalog, setCatalog] = useState<Record<string, InquiryCatalogItem>>(
    {},
  );
  const venueButton = useRef<HTMLButtonElement>(null);
  const servicesButton = useRef<HTMLButtonElement>(null);
  const zone = state.bookingTimeZone;

  const activeDays = state.days.filter((day) => !isPastDay(day));

  const history = state.days.filter(isPastDay);

  const day =
    state.days.find(({ id }) => id === selectedDayId) ??
    activeDays[0] ??
    history[0];

  const canPlan = state.canManageDays && !state.terminalState;
  const canManageConfirmed =
    state.canManageDays && state.terminalState === "confirmed";
  const editable = canPlan && day?.status === "requested";
  const busy = pending || saving || checking;
  const draft = editable && day ? drafts[day.id] : undefined;
  const clocks = day
    ? {
        ...readClocks(day, zone),
        ...draft?.fields,
      }
    : { start: "", end: "" };
  const venue = draft?.fields.venue ?? day;
  const services = day ? dayServices(day, draft?.fields.services) : [];
  const checks = day ? dayChecks(day) : [];

  const checked = checks.filter(
    ({ status, stale }) => status === "works" && !stale,
  ).length;

  const validation =
    day && draft ? validateDraft(day, zone, draft.fields) : undefined;
  const endsAt = validation?.plan ? validation.plan.endsAt : day?.endsAt;
  const endsNextDay =
    !!day && !!endsAt && localInput(endsAt, zone).slice(0, 10) > day.date;

  const blockedReasons = [
    ...new Set(
      checks.flatMap(({ blockedReason }) =>
        blockedReason ? [blockedReason] : [],
      ),
    ),
  ];

  const locked = !!(validation?.error || draft);
  const preferredDate =
    datePreference?.trim() || (dateFlexible ? "Flexible date" : "");

  const ready = activeDays.filter((item) => {
    if (item.status !== "requested" || drafts[item.id]) return false;

    return dayChecks(item).every(
      ({ status, stale, blockedReason }) =>
        status === "works" && !stale && !blockedReason,
    );
  });

  const scheduledCount = activeDays.filter(
    ({ status }) => status === "scheduled",
  ).length;

  useLayoutEffect(() => {
    onSavingChange?.(saving);
  }, [onSavingChange, saving]);

  function dayChecks(item: Day) {
    return state.checks
      .filter(({ dayId, group }) => dayId === item.id && group !== "budget")
      .map((check) => ({
        ...check,
        group: check.group as keyof typeof checkLabels,
      }));
  }

  function focusPicker(kind: "venue" | "service") {
    const opener = kind === "venue" ? venueButton : servicesButton;

    requestAnimationFrame(() => opener.current?.focus());
  }

  function selectDay(id: string) {
    setPicker(undefined);
    onSelectDay(id);
  }

  function rememberItems(items: InquiryCatalogItem[]) {
    setCatalog((current) => ({
      ...current,
      ...Object.fromEntries(items.map((item) => [item.id, item])),
    }));
  }

  async function recordCheck(check: (typeof checks)[number], checked: boolean) {
    if (!editable || locked || busy || check.blockedReason) return;

    setCheckErrorDay(undefined);
    setChecking(true);

    try {
      if (
        await onSave({
          kind: "record_check",
          dayId: check.dayId,
          group: check.group,
          status: checked ? "works" : "unchecked",
          note: check.note,
        })
      )
        return;
    } catch {
      // The shared save handler normally returns its feedback through props.
    } finally {
      setChecking(false);
    }

    setCheckErrorDay(check.dayId ?? undefined);
  }

  function renderRailDay(item: Day) {
    const itemChecks = dayChecks(item);

    const count = itemChecks.filter(
      ({ status, stale }) => status === "works" && !stale,
    ).length;

    const complete = ready.includes(item);
    const localDraft = canPlan ? drafts[item.id] : undefined;

    const status =
      item.status !== "requested"
        ? dayStatuses[item.status]
        : localDraft?.failed
          ? "Save failed"
          : localDraft
            ? "Unsaved changes"
            : complete
              ? "Ready"
              : itemChecks.some(({ blockedReason }) => blockedReason)
                ? "Details needed"
                : `${count} / ${itemChecks.length} checks`;

    return (
      <li key={item.id}>
        <Button
          variant="plain"
          className="inquiry-inline-day"
          aria-pressed={day?.id === item.id}
          aria-controls={editorId}
          aria-label={`${dateLabel(item.date)}, ${status}`}
          onClick={() => selectDay(item.id)}
        >
          <time dateTime={item.date}>
            <small>
              {formatEnPh(new Date(item.date), {
                timeZone: "UTC",
                month: "short",
              })}
            </small>
            {Number(item.date.slice(-2))}
          </time>
          <span>
            <strong>
              {formatEnPh(new Date(item.date), {
                timeZone: "UTC",
                weekday: "long",
              })}
            </strong>
            <small data-ready={complete || item.status === "scheduled"}>
              {complete && <Icon name="check" size={14} />}
              {status}
            </small>
          </span>
          <Icon name="chevron" size={16} />
        </Button>
      </li>
    );
  }

  function renderCatalog(item: Day, selectedVenue: Venue) {
    const venueName = selectedVenue.venueName || selectedVenue.venueDetails;

    const choose = (kind: "venue" | "service") =>
      setPicker({ dayId: item.id, kind });

    return (
      <div className="inquiry-inline-catalog">
        <section>
          <header hidden={editable && !venueName}>
            <h3>Venue</h3>
            {editable && venueName && (
              <Button
                variant="link"
                size="small"
                ref={venueButton}
                aria-label="Change venue"
                aria-haspopup="dialog"
                onClick={() => choose("venue")}
              >
                Change
              </Button>
            )}
          </header>
          {venueName ? (
            <div className="inquiry-inline-tile">
              <SelectionPhoto
                key={selectedVenue.venueId ?? venueName}
                organizerId={organizerId}
                inquiryId={inquiryId}
                id={selectedVenue.venueId}
                kind="venue"
                name={selectedVenue.venueName ?? venueName}
                item={
                  selectedVenue.venueId
                    ? catalog[selectedVenue.venueId]
                    : undefined
                }
              />
              <span>
                <strong>{venueName}</strong>
                {selectedVenue.venueDetails &&
                  selectedVenue.venueDetails !== venueName && (
                    <small>{selectedVenue.venueDetails}</small>
                  )}
                {item.setup && <small>{item.setup}</small>}
              </span>
              {editable && (
                <Button
                  variant="plain"
                  size="icon"
                  icon="close"
                  aria-label={`Remove venue ${venueName}`}
                  onClick={() => {
                    edit(item.id, {
                      venue: {
                        venueId: null,
                        venueName: null,
                        venueDetails: null,
                      },
                    });
                    focusPicker("venue");
                  }}
                />
              )}
            </div>
          ) : editable ? (
            <Button
              variant="secondary"
              className="inquiry-inline-empty-tile"
              icon="plus"
              ref={venueButton}
              aria-haspopup="dialog"
              onClick={() => choose("venue")}
            >
              Add venue
              <CatalogExamples
                organizerId={organizerId}
                inquiryId={inquiryId}
                kind="venue"
              />
            </Button>
          ) : (
            <p>No venue selected.</p>
          )}
        </section>

        <section>
          <header hidden={editable && !services.length}>
            <h3>Services</h3>
            {editable && services.length > 0 && (
              <Button
                variant="link"
                size="small"
                icon="plus"
                ref={servicesButton}
                aria-haspopup="dialog"
                onClick={() => choose("service")}
              >
                Edit services
              </Button>
            )}
          </header>
          {services.length > 0 ? (
            <ul
              className="inquiry-inline-service-tiles"
              aria-label="Selected services"
            >
              {services.map((service) => (
                <li key={serviceKey(service)} className="inquiry-inline-tile">
                  <SelectionPhoto
                    organizerId={organizerId}
                    inquiryId={inquiryId}
                    id={service.serviceId}
                    kind="service"
                    name={service.name}
                    item={
                      service.serviceId ? catalog[service.serviceId] : undefined
                    }
                  />
                  <span>
                    <strong>{service.name}</strong>
                    {!editable && (
                      <small>
                        {service.hours == null
                          ? "Hours open"
                          : `${service.hours} ${service.hours === 1 ? "hour" : "hours"}`}
                      </small>
                    )}
                  </span>
                  {editable && (
                    <Button
                      variant="plain"
                      size="icon"
                      icon="close"
                      aria-label={`Remove service ${service.name}`}
                      onClick={() => {
                        edit(item.id, {
                          services: {
                            ...draft?.fields.services,
                            [serviceKey(service)]: null,
                          },
                        });
                        focusPicker("service");
                      }}
                    />
                  )}
                  {editable && (
                    <ServiceHours
                      service={service}
                      onChange={(hours) =>
                        edit(item.id, {
                          services: {
                            ...draft?.fields.services,
                            [serviceKey(service)]: { ...service, hours },
                          },
                        })
                      }
                    />
                  )}
                </li>
              ))}
            </ul>
          ) : editable ? (
            <Button
              variant="secondary"
              className="inquiry-inline-empty-tile"
              icon="plus"
              ref={servicesButton}
              aria-haspopup="dialog"
              onClick={() => choose("service")}
            >
              Add services
              <CatalogExamples
                organizerId={organizerId}
                inquiryId={inquiryId}
                kind="service"
              />
            </Button>
          ) : (
            <p>No services selected.</p>
          )}
        </section>
      </div>
    );
  }

  return (
    <section
      className="inquiry-inline-planning"
      aria-label="Event day planning"
    >
      <section className="inquiry-inline-rail" aria-label="Event days">
        <header>
          <h2>Event days</h2>
          {canPlan && (
            <Button
              size="small"
              icon="plus"
              disabled={busy}
              onClick={() => onDayCommand({ kind: "add" })}
            >
              Add day
            </Button>
          )}
        </header>
        {activeDays.length > 0 ? (
          <>
            {!state.terminalState && (
              <p>
                {ready.length} of {activeDays.length} days ready
              </p>
            )}
            {state.terminalState === "confirmed" && (
              <p>{scheduledCount} scheduled</p>
            )}
            <ul>{activeDays.map(renderRailDay)}</ul>
          </>
        ) : (
          <p>No active event days.</p>
        )}
        {history.length > 0 && (
          <details open={(!!day && isPastDay(day)) || undefined}>
            <summary>Moved and cancelled days</summary>
            <ul>{history.map(renderRailDay)}</ul>
          </details>
        )}
        {!state.terminalState && preferredDate && <p>{preferredDate}</p>}
        {!state.terminalState &&
          (state.days.length > 1 || state.datesAreAlternatives) && (
            <div className="inquiry-inline-date-options">
              <p>
                {state.datesAreAlternatives
                  ? "Date alternatives"
                  : "All days are planned together"}
              </p>
              {state.datesAreAlternatives && (
                <p>
                  Keep the planned days together or remove dates you are no
                  longer considering.
                </p>
              )}
              {canPlan && (
                <Button
                  size="small"
                  variant="secondary"
                  disabled={busy}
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
        {canManageConfirmed && (
          <Button
            size="small"
            variant="secondary"
            disabled={busy}
            onClick={() => onDayCommand({ kind: "cancel-booking" })}
          >
            Cancel booking
          </Button>
        )}
      </section>

      <div id={editorId} className="inquiry-inline-editor">
        {feedback}
        {!state.canManageDays && (
          <p>Only organizer managers can edit event days.</p>
        )}
        {day && venue && (
          <>
            <header>
              <h2>
                <time dateTime={day.date}>{dateLabel(day.date)}</time>
              </h2>
              <span>{zone === "Asia/Manila" ? "Manila time" : zone}</span>
            </header>
            <div className="inquiry-inline-clocks">
              {(["start", "end"] as const).map((field) => (
                <ClockField
                  key={field}
                  field={field}
                  value={clocks[field]}
                  readOnly={!editable}
                  error={field === "end" ? validation?.error : undefined}
                  onChange={(value) => {
                    if (value !== clocks[field])
                      edit(day.id, { [field]: value });
                  }}
                />
              ))}
              {editable && validClock(clocks.start) && (
                <div
                  className="inquiry-inline-options inquiry-inline-duration"
                  role="group"
                  aria-label="Set end time by duration"
                >
                  <span>Duration</span>
                  {durations.map((hours) => {
                    const end = endAfter(clocks.start, hours);

                    return (
                      <Button
                        key={hours}
                        size="small"
                        variant="secondary"
                        aria-pressed={
                          clocks.end === end &&
                          endsNextDay === end < clocks.start
                        }
                        onClick={() => {
                          if (
                            clocks.end !== end ||
                            endsNextDay !== end < clocks.start
                          )
                            edit(day.id, { end });
                        }}
                      >
                        {hours} hr
                      </Button>
                    );
                  })}
                </div>
              )}
              {endsNextDay && (
                <p className="inquiry-inline-duration">Ends the next day.</p>
              )}
            </div>
            {renderCatalog(day, venue)}

            <section
              className="inquiry-inline-checklist"
              aria-labelledby={checklistId}
            >
              <header>
                <h3 id={checklistId}>Day checklist</h3>
                <Badge
                  tone={
                    checked === checks.length &&
                    !locked &&
                    !blockedReasons.length
                      ? "success"
                      : "neutral"
                  }
                >
                  {editable &&
                  (locked ||
                    (checks.length > 0 &&
                      checks.every(({ blockedReason }) => blockedReason)))
                    ? "Locked"
                    : `${checked} of ${checks.length} checked`}
                </Badge>
              </header>
              {editable && blockedReasons.length > 0 && (
                <p id={`${checklistId}-hint`}>{blockedReasons.join(" ")}</p>
              )}
              <fieldset
                aria-labelledby={checklistId}
                aria-describedby={
                  editable && blockedReasons.length > 0
                    ? `${checklistId}-hint`
                    : undefined
                }
                disabled={
                  !editable ||
                  busy ||
                  locked ||
                  checks.every(({ blockedReason }) => !!blockedReason)
                }
              >
                {checks.map((check) => {
                  const status = check.stale
                    ? "Review needed"
                    : check.status === "issue"
                      ? "Issue"
                      : null;

                  return (
                    <div className="inquiry-inline-check" key={check.group}>
                      <label>
                        <Input
                          variant="plain"
                          type="checkbox"
                          name={check.group}
                          disabled={!!check.blockedReason}
                          checked={!check.stale && check.status === "works"}
                          onChange={(event) =>
                            void recordCheck(check, event.currentTarget.checked)
                          }
                        />
                        <span>{checkLabels[check.group]}</span>
                        {status && (
                          <Badge tone={check.stale ? "warning" : "danger"}>
                            {status}
                          </Badge>
                        )}
                      </label>
                      {status && check.note && <p>{check.note}</p>}
                      {check.stale && check.scope.length > 0 && (
                        <details>
                          <summary>Previous check details</summary>
                          <dl>
                            {check.scope.map(({ label, value }, index) => (
                              <div key={index}>
                                <dt>{label}</dt>
                                <dd>{formatWorkflowValue(label, value)}</dd>
                              </div>
                            ))}
                          </dl>
                        </details>
                      )}
                    </div>
                  );
                })}
              </fieldset>
              {checkErrorDay === day.id && !feedback && (
                <p role="alert">Day check could not be saved. Try again.</p>
              )}
            </section>
            {draft?.failed ? (
              <div className="inquiry-inline-save">
                <p role="status">Day changes are still unsaved.</p>
                <Button
                  variant="secondary"
                  size="small"
                  disabled={busy}
                  onClick={() => edit(day.id, {})}
                >
                  Retry save
                </Button>
              </div>
            ) : (
              draft &&
              !validation?.error && <p role="status">Saving day changes…</p>
            )}
            {editable && (
              <Button
                variant="link"
                size="small"
                disabled={busy}
                onClick={() => onDayCommand({ kind: "remove", dayId: day.id })}
              >
                Remove day
              </Button>
            )}
            {canManageConfirmed &&
              (day.status === "scheduled" || day.status === "postponed") && (
                <div className="inquiry-inline-options">
                  <Button
                    variant="secondary"
                    size="small"
                    disabled={busy}
                    onClick={() =>
                      onDayCommand({ kind: "move", dayId: day.id })
                    }
                  >
                    Move day
                  </Button>
                  {day.status === "scheduled" && (
                    <Button
                      variant="secondary"
                      size="small"
                      disabled={busy}
                      onClick={() =>
                        onDayCommand({ kind: "postpone", dayId: day.id })
                      }
                    >
                      Postpone day
                    </Button>
                  )}
                  <Button
                    variant="secondary"
                    size="small"
                    disabled={busy}
                    onClick={() =>
                      onDayCommand({ kind: "cancel", dayId: day.id })
                    }
                  >
                    Cancel day
                  </Button>
                </div>
              )}
            {day.replacementEventDayId &&
              (() => {
                const replacement = state.days.find(
                  ({ id }) => id === day.replacementEventDayId,
                );

                return (
                  replacement && (
                    <Button
                      variant="link"
                      onClick={() => selectDay(replacement.id)}
                    >
                      Moved to {dateLabel(replacement.date)}
                    </Button>
                  )
                );
              })()}
            {editable && picker?.dayId === day.id && (
              <InquiryCatalogDialog
                key={`${day.id}:${picker.kind}`}
                organizerId={organizerId}
                inquiryId={inquiryId}
                dayLabel={dateLabel(day.date)}
                onClose={() => setPicker(undefined)}
                daySelection={
                  picker.kind === "venue"
                    ? {
                        kind: "venue",
                        selectedId: venue.venueId,
                        select: (item) => {
                          rememberItems([item]);

                          if (venue.venueId !== item.id) {
                            edit(day.id, {
                              venue: {
                                venueId: item.id,
                                venueName: item.name,
                                venueDetails: null,
                              },
                            });
                          }

                          setPicker(undefined);
                          focusPicker("venue");
                        },
                      }
                    : {
                        kind: "service",
                        selectedIds: services.flatMap(({ serviceId }) =>
                          serviceId ? [serviceId] : [],
                        ),
                        customCount: services.filter(
                          ({ serviceId }) => !serviceId,
                        ).length,
                        apply: (removedIds, additions) => {
                          const added = additions.map<Service>((item) => {
                            const preference = state.servicePreferences.find(
                              ({ serviceId }) => serviceId === item.id,
                            );

                            return {
                              preferenceId: preference?.id,
                              serviceId: item.id,
                              name: preference?.name ?? item.name,
                              hours: preference?.hours ?? null,
                              notes: preference?.notes ?? null,
                            };
                          });

                          rememberItems(additions);

                          if (added.length || removedIds.length)
                            edit(day.id, {
                              services: {
                                ...draft?.fields.services,
                                ...Object.fromEntries(
                                  removedIds.map((id) => [id, null]),
                                ),
                                ...Object.fromEntries(
                                  added.map((service) => [
                                    serviceKey(service),
                                    service,
                                  ]),
                                ),
                              },
                            });

                          setPicker(undefined);
                          focusPicker("service");
                        },
                      }
                }
              />
            )}
          </>
        )}
      </div>
    </section>
  );
}
