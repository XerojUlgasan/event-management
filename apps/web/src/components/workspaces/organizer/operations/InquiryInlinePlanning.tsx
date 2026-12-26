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
  FormField,
  Input,
  InputGroup,
} from "@event-management/ui";
import type { InquiryCatalogItem } from "@event-management/contracts/inquiry-desk";
import {
  applicableInquiryDayChecks,
  eventDayPlanSchema,
  inquiryPlanningScope,
  type InquiryCheck,
  type EventDayPlan,
  type InquiryWorkflow,
  type InquiryWorkflowAction,
} from "@event-management/contracts/inquiry-workflow";
import { MAX_BOOKING_ADDON_HOURS } from "@event-management/contracts/limits/booking-requests";
import {
  CatalogExamples,
  ClockField,
  durations,
  endAfter,
} from "./InquiryDayFields";

import {
  localInput,
  zonedInstant,
} from "../../../../lib/utils/event-days/event-day-time";
import { formatEnPh } from "../../../../lib/utils/formatting/dates";
import { InquiryCatalogThumbnail } from "../../../booking-requests/InquiryCatalogThumbnail";
import { InquiryCatalogDialog } from "./InquiryCatalogDialog";
import { InquiryEventDayCard } from "./InquiryEventDayCard";
import { formatWorkflowValue, type DayCommand } from "./InquiryPlanning";

type Day = InquiryWorkflow["days"][number];

type Service = Day["services"][number];

type Venue = { venueId: string | null; venueName: string | null };

type DayPackage = { packageId: string | null; packageName: string | null };

type PickerKind = "venue" | "service" | "package";

type Clocks = { start: string; end: string };

type DayFields = Partial<Clocks> & {
  endDate?: string;
  venue?: Venue;
  package?: DayPackage;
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
  if (
    fields.start === undefined &&
    fields.end === undefined &&
    fields.endDate === undefined
  )
    return { startsAt: day.startsAt, endsAt: day.endsAt };

  const { start, end } = { ...readClocks(day, zone), ...fields };
  const endDate =
    fields.endDate ??
    day.endDate ??
    (start && end && end < start ? followingDate(day.date) : day.date);

  const startsAt = readInstant(day.date, start, zone, day.startsAt);
  const endsAt = readInstant(endDate, end, zone, day.endsAt);

  if (startsAt && endsAt && Date.parse(endsAt) <= Date.parse(startsAt))
    throw new Error("End time must be after start time.");

  return { startsAt, endsAt };
}

function serviceKey(service: Service) {
  return service.serviceId;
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
    ({ serviceId, requestedHours, requestedPax, notes }) => ({
      serviceId,
      ...(requestedHours !== null && { requestedHours }),
      ...(requestedPax != null && { requestedPax }),
      ...(notes?.trim() && { notes: notes.trim() }),
    }),
  );

  return {
    date: day.date,
    ...resolveTimes(day, zone, fields),
    venueId: venue.venueId,
    packageId: (fields.package ?? day).packageId,
    guestCount: day.guestCount,
    setup: day.setup,
    notes: day.notes,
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
        eventDayId: next.dayId,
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
    service.requestedHours == null ? "" : String(service.requestedHours),
  );
  const [error, setError] = useState<string>();

  useEffect(() => {
    setValue(
      service.requestedHours == null ? "" : String(service.requestedHours),
    );
    setError(undefined);
  }, [service.requestedHours]);

  function commit() {
    if (value === "") {
      setError(undefined);

      if (service.requestedHours !== null) onChange(null);

      return;
    }

    const hours = Number(value);

    if (
      !Number.isFinite(hours) ||
      hours <= 0 ||
      hours > MAX_BOOKING_ADDON_HOURS
    ) {
      setError(
        `Enter hours above 0 up to ${MAX_BOOKING_ADDON_HOURS}, or leave blank.`,
      );

      return;
    }

    setError(undefined);

    if (hours !== service.requestedHours) onChange(hours);
  }

  return (
    <FormField
      label={`Hours for ${service.name}`}
      error={error}
      className="inquiry-inline-service-field"
    >
      {(props) => (
        <InputGroup trailing={<span>hrs</span>}>
          <Input
            {...props}
            variant="plain"
            type="number"
            min="0"
            max={MAX_BOOKING_ADDON_HOURS}
            step="any"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            onBlur={commit}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur();
            }}
          />
        </InputGroup>
      )}
    </FormField>
  );
}

function ServicePax({
  service,
  onChange,
}: {
  service: Service;
  onChange: (pax: number | null) => void;
}) {
  const [value, setValue] = useState(
    service.requestedPax == null ? "" : String(service.requestedPax),
  );
  const [error, setError] = useState<string>();

  useEffect(() => {
    setValue(service.requestedPax == null ? "" : String(service.requestedPax));
    setError(undefined);
  }, [service.requestedPax]);

  function commit() {
    if (value === "") {
      setError(undefined);

      if (service.requestedPax !== null) onChange(null);

      return;
    }

    const pax = Number(value);

    if (!Number.isInteger(pax) || pax < 1 || pax > 2147483647) {
      setError("Enter a whole number of guests, or leave blank.");

      return;
    }

    setError(undefined);

    if (pax !== service.requestedPax) onChange(pax);
  }

  return (
    <FormField
      label={`Guests for ${service.name}`}
      error={error}
      className="inquiry-inline-service-field"
    >
      {(props) => (
        <InputGroup trailing={<span>guests</span>}>
          <Input
            {...props}
            variant="plain"
            type="number"
            min="1"
            max="2147483647"
            step="1"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            onBlur={commit}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur();
            }}
          />
        </InputGroup>
      )}
    </FormField>
  );
}

export function InquiryInlinePlanning({
  state,
  organizerId,
  inquiryId,
  selectedDayId,
  onSelectDay,
  pending,
  feedback,
  onDayCommand,
  onSave,
  onSavingChange,
}: {
  state: InquiryWorkflow;
  organizerId: string;
  inquiryId: string;
  selectedDayId?: string;
  onSelectDay: (dayId: string) => void;
  pending: boolean;
  feedback?: ReactNode;
  onDayCommand: (command: DayCommand) => void;
  onSave: (action: InquiryWorkflowAction) => Promise<boolean | undefined>;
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
    kind: PickerKind;
  }>();
  const [catalog, setCatalog] = useState<Record<string, InquiryCatalogItem>>(
    {},
  );
  const packageButton = useRef<HTMLButtonElement>(null);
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
    state.canManageDays &&
    (!state.terminalState || state.terminalState === "confirmed") &&
    state.days.some(
      ({ status }) => status === "scheduled" || status === "postponed",
    );

  const editable = canPlan && day?.status === "requested";
  const busy = pending || saving || checking;
  const draft = editable && day ? drafts[day.id] : undefined;
  const clocks = day
    ? {
        ...readClocks(day, zone),
        ...draft?.fields,
      }
    : { start: "", end: "" };
  const venue =
    draft?.fields.venue ??
    (day ? { venueId: day.venueId, venueName: day.venueName } : undefined);
  const services = day ? dayServices(day, draft?.fields.services) : [];
  const checksByDay = new Map<
    string,
    Map<InquiryCheck["group"], InquiryCheck>
  >();

  for (const check of state.checks) {
    const dayChecks = checksByDay.get(check.eventDayId);

    if (dayChecks) dayChecks.set(check.group, check);
    else checksByDay.set(check.eventDayId, new Map([[check.group, check]]));
  }

  const readinessByDay = new Map(
    state.days.map((item) => {
      const hasSelection = inquiryPlanningScope(item).available;
      const expected = hasSelection ? applicableInquiryDayChecks(item) : [];
      const savedChecks = checksByDay.get(item.id);

      const checks = expected.flatMap((group) => savedChecks?.get(group) ?? []);

      const verified = checks.filter(
        ({ status, stale, blockedReason }) =>
          status === "works" && !stale && !blockedReason,
      ).length;

      const complete =
        hasSelection && !drafts[item.id] && verified === expected.length;

      return [
        item.id,
        {
          hasSelection,
          checks,
          expectedCount: expected.length,
          verified,
          complete,
          ready: item.status === "requested" && complete,
        },
      ] as const;
    }),
  );

  const readiness = day && readinessByDay.get(day.id);
  const checks = readiness?.checks ?? [];

  const validation =
    day && draft ? validateDraft(day, zone, draft.fields) : undefined;
  const endsAt = validation?.plan ? validation.plan.endsAt : day?.endsAt;
  const endDate =
    draft?.fields.endDate ??
    (endsAt ? localInput(endsAt, zone).slice(0, 10) : day?.date) ??
    "";

  const blockedReasons = [
    ...new Set(
      checks.flatMap(({ blockedReason }) =>
        blockedReason ? [blockedReason] : [],
      ),
    ),
  ];

  const locked = !!(validation?.error || draft);

  const readyCount = activeDays.filter(
    ({ id }) => readinessByDay.get(id)?.ready,
  ).length;

  const scheduledCount = activeDays.filter(
    ({ status }) => status === "scheduled",
  ).length;

  useLayoutEffect(() => {
    onSavingChange?.(saving);
  }, [onSavingChange, saving]);

  function focusPicker(kind: PickerKind) {
    const opener = {
      package: packageButton,
      venue: venueButton,
      service: servicesButton,
    }[kind];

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
          eventDayId: check.eventDayId,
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

    setCheckErrorDay(check.eventDayId);
  }

  function renderRailDay(item: Day) {
    const result = readinessByDay.get(item.id)!;
    const complete = state.canManageDays && result.ready;
    const localDraft = canPlan ? drafts[item.id] : undefined;

    const status =
      !state.canManageDays || item.status !== "requested"
        ? dayStatuses[item.status]
        : localDraft?.failed
          ? "Save failed"
          : localDraft
            ? "Unsaved changes"
            : complete
              ? "Ready"
              : !result.hasSelection
                ? "Incomplete"
                : result.checks.some(({ blockedReason }) => blockedReason)
                  ? "Details needed"
                  : `${result.verified} / ${result.expectedCount} checks`;

    return (
      <li key={item.id}>
        <InquiryEventDayCard
          date={item.date}
          status={status}
          selected={day?.id === item.id}
          controls={editorId}
          onSelect={() => selectDay(item.id)}
          positive={complete || item.status === "scheduled"}
          showCheck={complete}
        />
      </li>
    );
  }

  function renderCatalog(item: Day, selectedVenue: Venue) {
    const venueName = selectedVenue.venueName;

    const { packageId, packageName } = draft?.fields.package ?? item;

    const choose = (kind: PickerKind) => setPicker({ dayId: item.id, kind });

    return (
      <div className="inquiry-inline-catalog">
        <section>
          <header hidden={editable && !packageId}>
            <h3>Package</h3>
            {editable && packageId && (
              <Button
                variant="link"
                size="small"
                ref={packageButton}
                aria-label="Change package"
                aria-haspopup="dialog"
                onClick={() => choose("package")}
              >
                Change
              </Button>
            )}
          </header>
          {packageId ? (
            <div className="inquiry-inline-tile">
              <InquiryCatalogThumbnail
                key={`${item.id}:${packageId}`}
                organizerId={organizerId}
                inquiryId={inquiryId}
                eventDayId={item.id}
                id={packageId}
                kind="package"
                name={packageName ?? ""}
                item={catalog[packageId]}
              />
              <strong>{packageName}</strong>
            </div>
          ) : editable ? (
            <Button
              variant="secondary"
              className="inquiry-inline-empty-tile"
              icon="plus"
              ref={packageButton}
              aria-haspopup="dialog"
              onClick={() => choose("package")}
            >
              Add package
              <CatalogExamples
                organizerId={organizerId}
                inquiryId={inquiryId}
                kind="package"
              />
            </Button>
          ) : (
            <p>No package selected</p>
          )}
        </section>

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
              <InquiryCatalogThumbnail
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
            <p>Not requested</p>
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
                <li
                  key={`${item.id}:${serviceKey(service)}`}
                  className="inquiry-inline-tile inquiry-inline-service"
                >
                  <InquiryCatalogThumbnail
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
                        {service.requestedHours == null
                          ? "Hours open"
                          : `${service.requestedHours} ${service.requestedHours === 1 ? "hour" : "hours"}`}
                        {service.requestedPax != null
                          ? ` · ${service.requestedPax} ${service.requestedPax === 1 ? "guest" : "guests"}`
                          : ""}
                      </small>
                    )}
                  </span>
                  {editable && (
                    <div className="inquiry-inline-service-fields">
                      <ServiceHours
                        service={service}
                        onChange={(hours) =>
                          edit(item.id, {
                            services: {
                              ...draft?.fields.services,
                              [serviceKey(service)]: {
                                ...service,
                                requestedHours: hours,
                              },
                            },
                          })
                        }
                      />
                      <ServicePax
                        service={service}
                        onChange={(pax) =>
                          edit(item.id, {
                            services: {
                              ...draft?.fields.services,
                              [serviceKey(service)]: {
                                ...service,
                                requestedPax: pax,
                              },
                            },
                          })
                        }
                      />
                    </div>
                  )}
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
            <p>Not requested</p>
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
            {state.canManageDays && !state.terminalState && (
              <p aria-live="polite">
                {readyCount} of {activeDays.length} days ready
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
              <FormField label="End date">
                {(props) => (
                  <Input
                    {...props}
                    type="date"
                    min={day.date}
                    value={endDate}
                    readOnly={!editable}
                    onChange={(event) =>
                      edit(day.id, { endDate: event.currentTarget.value })
                    }
                  />
                )}
              </FormField>
              {endDate === followingDate(day.date) && (
                <p className="inquiry-inline-duration">Ends the next day.</p>
              )}
              {editable && validClock(clocks.start) && (
                <div
                  className="inquiry-inline-options inquiry-inline-duration"
                  role="group"
                  aria-label="Set end time by duration"
                >
                  <span>Duration</span>
                  {durations.map((hours) => {
                    const end = endAfter(clocks.start, hours);
                    const durationEndDate =
                      end < clocks.start ? followingDate(day.date) : day.date;

                    return (
                      <Button
                        key={hours}
                        size="small"
                        variant="secondary"
                        aria-pressed={
                          clocks.end === end && endDate === durationEndDate
                        }
                        onClick={() => {
                          if (clocks.end !== end || endDate !== durationEndDate)
                            edit(day.id, { end, endDate: durationEndDate });
                        }}
                      >
                        {hours} hr
                      </Button>
                    );
                  })}
                </div>
              )}
            </div>
            {renderCatalog(day, venue)}

            {state.canManageDays && (
              <section
                className="inquiry-inline-checklist"
                aria-labelledby={checklistId}
              >
                <header>
                  <h3 id={checklistId}>Day checklist</h3>
                  <Badge
                    tone={
                      readiness?.complete
                        ? "success"
                        : readiness?.hasSelection
                          ? "neutral"
                          : "warning"
                    }
                  >
                    {!readiness?.hasSelection
                      ? "Incomplete"
                      : editable &&
                          (locked ||
                            (checks.length > 0 &&
                              checks.every(
                                ({ blockedReason }) => blockedReason,
                              )))
                        ? "Locked"
                        : `${readiness.verified} of ${readiness.expectedCount} checked`}
                  </Badge>
                </header>
                {editable && !readiness?.hasSelection && (
                  <p>
                    Add a package, venue, or service to start the day checklist.
                  </p>
                )}
                {editable &&
                  readiness?.hasSelection &&
                  checks.length < readiness.expectedCount && (
                    <p>
                      Some day checks are unavailable. Reopen Event details to
                      try again.
                    </p>
                  )}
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
                              void recordCheck(
                                check,
                                event.currentTarget.checked,
                              )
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
            )}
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
                variant="secondary"
                size="small"
                disabled={busy}
                onClick={() => onDayCommand({ kind: "edit", dayId: day.id })}
              >
                Edit day details
              </Button>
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
                  picker.kind !== "service"
                    ? {
                        kind: picker.kind,
                        selectedId:
                          picker.kind === "venue"
                            ? venue.venueId
                            : (draft?.fields.package ?? day).packageId,
                        select: (item) => {
                          rememberItems([item]);

                          if (picker.kind === "venue") {
                            if (venue.venueId !== item.id)
                              edit(day.id, {
                                venue: {
                                  venueId: item.id,
                                  venueName: item.name,
                                },
                              });
                          } else if (
                            (draft?.fields.package ?? day).packageId !== item.id
                          ) {
                            edit(day.id, {
                              package: {
                                packageId: item.id,
                                packageName: item.name,
                              },
                            });
                          }

                          setPicker(undefined);
                          focusPicker(picker.kind);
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
                            return {
                              serviceId: item.id,
                              name: item.name,
                              requestedHours: null,
                              requestedPax: null,
                              notes: null,
                              included: false,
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
