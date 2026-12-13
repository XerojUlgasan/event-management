import { useState, type ReactNode, type SubmitEvent } from "react";
import {
  Button,
  FormField,
  Input,
  Select,
  Textarea,
} from "@event-management/ui";
import {
  INQUIRY_WORKFLOW_LIMITS as limits,
  eventDayPlanSchema,
  applicableInquiryDayChecks,
  inquiryPlanningScope,
  hasDayVenue,
  type InquiryDayCheckGroup,
  type EventDayPlan,
  type InquiryWorkflow,
  type InquiryWorkflowAction,
} from "@event-management/contracts/inquiry-workflow";
import {
  MAX_BOOKING_ADDON_HOURS,
  MAX_BOOKING_ADDON_SERVICES,
} from "@event-management/contracts/limits/booking-requests";
import type { InquiryCatalogItem } from "@event-management/contracts/inquiry-desk";
import {
  localInput,
  zonedInstant,
} from "../../../../lib/utils/event-days/event-day-time";
import { InquiryCatalogDialog } from "./InquiryCatalogDialog";
import { checkTitles } from "./InquiryPlanning";

type Service = NonNullable<EventDayPlan["services"]>[number];

type PlannedDay = InquiryWorkflow["days"][number];

type MoveCheck = InquiryDayCheckGroup;

const fieldText = (form: FormData, field: string) =>
  String(form.get(field) ?? "").trim() || null;

function readTime(
  date: string,
  time: string | null,
  zone: string,
  saved: string | null,
) {
  if (!time) return null;

  const input = `${date}T${time}`;

  return saved && localInput(saved, zone) === input
    ? saved
    : zonedInstant(input, zone);
}

function sameService(a: Service, b: Service) {
  return a.serviceId && b.serviceId
    ? a.serviceId === b.serviceId
    : !a.serviceId &&
        !b.serviceId &&
        a.name.trim().toLowerCase() === b.name.trim().toLowerCase();
}

export function InquiryDayEditor({
  organizerId,
  inquiryId,
  day,
  move,
  state,
  pending,
  feedback,
  onSave,
  onCancel,
}: {
  organizerId: string;
  inquiryId: string;
  day?: PlannedDay;
  move: boolean;
  state: InquiryWorkflow;
  pending: boolean;
  feedback: ReactNode;
  onSave: (action: InquiryWorkflowAction) => void;
  onCancel: () => void;
}) {
  const zone = state.bookingTimeZone;
  const initialStart = localInput(day?.startsAt ?? null, zone);
  const initialEnd = localInput(day?.endsAt ?? null, zone);
  const [venue, setVenue] = useState({
    id: day?.venueId ?? null,
    name: day?.venueName ?? "",
    details: day?.venueDetails ?? "",
  });

  const [services, setServices] = useState<{ key: string; value: Service }[]>(
    () =>
      (day?.services ?? state.packageServices).map(
        ({ id, serviceId, name, hours, notes }) => ({
          key: id ?? crypto.randomUUID(),
          value: { id, serviceId, name, hours, notes },
        }),
      ),
  );

  const [pickKind, setPickKind] = useState<"venue" | "service">();
  const [error, setError] = useState("");
  const [preference, setPreference] = useState("");
  const [replacementTimesReady, setReplacementTimesReady] = useState(false);
  const [verified, setVerified] = useState<Partial<Record<MoveCheck, boolean>>>(
    {},
  );
  const canAddService = services.length < MAX_BOOKING_ADDON_SERVICES;

  const replacement = {
    venueId: venue.id,
    venueName: venue.name,
    venueDetails: venue.details,
    services: services
      .map(({ value }) => value)
      .filter(({ name }) => name.trim()),
  };

  const availability = inquiryPlanningScope(
    state.hasPackage,
    state.hasVenuePreference,
    state.servicePreferences,
    [
      ...state.days.filter(
        ({ id, status }) =>
          id !== day?.id && status !== "cancelled" && status !== "moved",
      ),
      replacement,
    ],
  );

  const moveChecks = applicableInquiryDayChecks(availability, replacement);

  const missingMoveCheck = (group: MoveCheck) =>
    !replacementTimesReady ||
    (group === "venue_and_setup" && !hasDayVenue(replacement)) ||
    (group === "services" && replacement.services.length === 0);

  function clearVerified(group?: MoveCheck) {
    if (move)
      setVerified((current) => (group ? { ...current, [group]: false } : {}));
  }

  function addService(service: Service) {
    if (
      !canAddService ||
      (service.name &&
        services.some(({ value }) => sameService(value, service)))
    )
      return;

    clearVerified("services");
    setServices((current) => [
      ...current,
      {
        key: crypto.randomUUID(),
        value: service,
      },
    ]);
  }

  function updateService(key: string, fields: Partial<Service>) {
    clearVerified("services");
    setServices((current) =>
      current.map((row) =>
        row.key === key ? { ...row, value: { ...row.value, ...fields } } : row,
      ),
    );
  }

  function pickItem(item: InquiryCatalogItem) {
    if (item.kind === "venue" && item.id !== venue.id) {
      clearVerified("venue_and_setup");
      setVenue({ id: item.id, name: item.name, details: "" });
    }

    if (item.kind === "service")
      addService({
        serviceId: item.id,
        name: item.name,
        hours: null,
        notes: null,
      });

    setPickKind(undefined);
  }

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();

    if (pending) return;

    setError("");
    const form = new FormData(event.currentTarget);
    const date = fieldText(form, "date") ?? "";
    const endDate = fieldText(form, "endDate") ?? date;
    let startsAt: string | null;
    let endsAt: string | null;

    try {
      startsAt = readTime(
        date,
        fieldText(form, "start"),
        zone,
        day?.startsAt ?? null,
      );
      endsAt = readTime(
        endDate,
        fieldText(form, "end"),
        zone,
        day?.endsAt ?? null,
      );
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Enter valid event times.",
      );

      return;
    }

    if (startsAt && endsAt && Date.parse(endsAt) <= Date.parse(startsAt)) {
      setError(
        "End time must be after start time. For an overnight event, select the end date.",
      );

      return;
    }

    const plan = eventDayPlanSchema.safeParse({
      date,
      startsAt,
      endsAt,
      venueId: venue.id,
      venueName: venue.name.trim() || null,
      venueDetails: venue.details.trim() || null,
      setup: fieldText(form, "setup"),
      services: services.map(({ value }) => value),
    });

    if (!plan.success) {
      setError(plan.error.issues[0]?.message ?? "Check the day details.");

      return;
    }

    if (move && day) {
      if (
        !startsAt ||
        !endsAt ||
        !moveChecks.length ||
        moveChecks.some((group) => !form.has(group))
      ) {
        setError(
          "Enter the replacement details and confirm every applicable check.",
        );

        return;
      }

      onSave({
        kind: "move_day",
        dayId: day.id,
        day: plan.data,
        checks: {
          date_and_crew: {
            status: "works",
            note: fieldText(form, "date_and_crew-note"),
          },
          ...(moveChecks.includes("venue_and_setup") && {
            venue_and_setup: {
              status: "works",
              note: fieldText(form, "venue_and_setup-note"),
            },
          }),
          ...(moveChecks.includes("services") && {
            services: {
              status: "works",
              note: fieldText(form, "services-note"),
            },
          }),
        },
      });

      return;
    }

    onSave({ kind: "save_day", dayId: day?.id ?? null, day: plan.data });
  }

  const availablePreferences = state.servicePreferences.flatMap(
    (item, index) =>
      services.some(({ value }) => sameService(value, item))
        ? []
        : [{ item, key: String(index) }],
  );

  return (
    <form className="planning-day-editor" onSubmit={submit}>
      <fieldset
        disabled={pending}
        className="planning-editor-section"
        onInput={(event) => {
          if (!move || !event.currentTarget.form) return;

          clearVerified();
          const form = new FormData(event.currentTarget.form);
          const date = fieldText(form, "date");
          const endDate = fieldText(form, "endDate") ?? date;

          if (!date || !endDate) {
            setReplacementTimesReady(false);

            return;
          }

          try {
            const next = new Date(`${date}T00:00:00Z`);
            next.setUTCDate(next.getUTCDate() + 1);
            const start = readTime(date, fieldText(form, "start"), zone, null);
            const end = readTime(endDate, fieldText(form, "end"), zone, null);
            setReplacementTimesReady(
              Boolean(
                start &&
                end &&
                Date.parse(end) > Date.parse(start) &&
                (endDate === date ||
                  endDate === next.toISOString().slice(0, 10)),
              ),
            );
          } catch {
            setReplacementTimesReady(false);
          }
        }}
      >
        <legend>Date and time</legend>
        <p className="inquiry-secondary">All times use {zone}.</p>
        <div className="planning-editor-grid">
          <FormField label={move ? "Replacement date" : "Event date"}>
            {(props) => (
              <Input
                {...props}
                type="date"
                name="date"
                required
                defaultValue={move ? "" : day?.date}
              />
            )}
          </FormField>
          <FormField label="Start time">
            {(props) => (
              <Input
                {...props}
                type="time"
                name="start"
                required={move}
                defaultValue={initialStart.slice(11)}
              />
            )}
          </FormField>
          <FormField label="End time">
            {(props) => (
              <Input
                {...props}
                type="time"
                name="end"
                required={move}
                defaultValue={initialEnd.slice(11)}
              />
            )}
          </FormField>
          <FormField
            label="End date"
            description="Choose a date when the event ends after midnight."
          >
            {(props) => (
              <Input
                {...props}
                name="endDate"
                type="date"
                defaultValue={
                  move || !day?.endDate || day.endDate === day.date
                    ? ""
                    : day.endDate
                }
              />
            )}
          </FormField>
        </div>
      </fieldset>
      <fieldset
        disabled={pending}
        className="planning-editor-section"
        onInput={() => clearVerified("venue_and_setup")}
      >
        <legend>Venue and setup</legend>
        <div className="inquiry-workflow-actions">
          <Button
            variant="secondary"
            size="small"
            onClick={() => setPickKind("venue")}
          >
            Choose catalog venue
          </Button>
          {venue.id && (
            <Button
              variant="light"
              size="small"
              onClick={() => {
                clearVerified("venue_and_setup");
                setVenue({ id: null, name: "", details: "" });
              }}
            >
              Use a custom venue
            </Button>
          )}
        </div>
        <FormField label={venue.id ? "Catalog venue" : "Custom venue name"}>
          {(props) => (
            <Input
              {...props}
              readOnly={!!venue.id}
              maxLength={limits.venue}
              value={venue.name}
              onChange={(event) => {
                const name = event.target.value;
                setVenue((current) => ({ ...current, name }));
              }}
            />
          )}
        </FormField>
        <FormField label="Venue location or details">
          {(props) => (
            <Input
              {...props}
              maxLength={limits.location}
              value={venue.details}
              onChange={(event) => {
                const details = event.target.value;
                setVenue((current) => ({ ...current, details }));
              }}
            />
          )}
        </FormField>
        <FormField label="Setup arrangements">
          {(props) => (
            <Textarea
              {...props}
              name="setup"
              rows={2}
              maxLength={limits.setupWindow}
              defaultValue={day?.setup ?? ""}
            />
          )}
        </FormField>
      </fieldset>
      <fieldset disabled={pending} className="planning-editor-section">
        <legend>Day services</legend>
        {services.length === 0 && (
          <p className="inquiry-secondary">No services assigned to this day.</p>
        )}
        {services.map(({ key, value: service }, index) => (
          <div key={key} className="planning-service-editor">
            {service.serviceId ? (
              <strong>{service.name}</strong>
            ) : (
              <FormField label={`Service ${index + 1} name`}>
                {(props) => (
                  <Input
                    {...props}
                    required
                    maxLength={limits.services}
                    value={service.name}
                    onChange={(event) =>
                      updateService(key, { name: event.target.value })
                    }
                  />
                )}
              </FormField>
            )}
            <FormField label="Hours">
              {(props) => (
                <Input
                  {...props}
                  type="number"
                  min="0"
                  step="any"
                  max={MAX_BOOKING_ADDON_HOURS}
                  value={service.hours ?? ""}
                  onChange={(event) =>
                    updateService(key, {
                      hours:
                        event.target.value === ""
                          ? null
                          : event.target.valueAsNumber,
                    })
                  }
                />
              )}
            </FormField>
            <FormField label="Private service notes">
              {(props) => (
                <Textarea
                  {...props}
                  rows={2}
                  maxLength={limits.staffNote}
                  value={service.notes ?? ""}
                  onChange={(event) =>
                    updateService(key, {
                      notes: event.target.value.trim()
                        ? event.target.value
                        : null,
                    })
                  }
                />
              )}
            </FormField>
            <Button
              variant="light"
              size="small"
              aria-label={`Remove ${service.name || `service ${index + 1}`}`}
              onClick={() => {
                clearVerified("services");
                setServices((current) =>
                  current.filter((row) => row.key !== key),
                );
              }}
            >
              Remove service
            </Button>
          </div>
        ))}
        {canAddService && availablePreferences.length > 0 && (
          <div className="planning-preference">
            <FormField label="Customer service preference">
              {(props) => (
                <Select
                  {...props}
                  value={preference}
                  onChange={(event) => setPreference(event.target.value)}
                >
                  <option value="">Select a service</option>
                  {availablePreferences.map(({ item, key }) => (
                    <option key={key} value={key}>
                      {item.name}
                    </option>
                  ))}
                </Select>
              )}
            </FormField>
            <Button
              variant="secondary"
              size="small"
              disabled={!preference}
              onClick={() => {
                const item = availablePreferences.find(
                  ({ key }) => key === preference,
                )?.item;

                if (item)
                  addService({
                    preferenceId: item.id,
                    serviceId: item.serviceId,
                    name: item.name,
                    hours: item.hours,
                    notes: item.notes,
                  });

                setPreference("");
              }}
            >
              Assign to day
            </Button>
          </div>
        )}
        <div className="inquiry-workflow-actions">
          <Button
            variant="secondary"
            size="small"
            disabled={!canAddService}
            onClick={() => setPickKind("service")}
          >
            Choose catalog service
          </Button>
          <Button
            variant="light"
            size="small"
            disabled={!canAddService}
            onClick={() =>
              addService({
                serviceId: null,
                name: "",
                hours: null,
                notes: null,
              })
            }
          >
            Add custom service
          </Button>
        </div>
      </fieldset>
      {move && (
        <fieldset disabled={pending} className="planning-editor-section">
          <legend>Verify the replacement</legend>
          {moveChecks.map((group) => (
            <div key={group} className="planning-move-check">
              <label>
                <Input
                  variant="plain"
                  type="checkbox"
                  name={group}
                  required
                  disabled={missingMoveCheck(group)}
                  checked={verified[group] ?? false}
                  onChange={(event) => {
                    const checked = event.target.checked;
                    setVerified((current) => ({
                      ...current,
                      [group]: checked,
                    }));
                  }}
                />
                {checkTitles[group]} verified
              </label>
              <FormField
                label={`${checkTitles[group]} note (private, optional)`}
              >
                {(props) => (
                  <Textarea
                    {...props}
                    name={`${group}-note`}
                    rows={2}
                    maxLength={limits.staffNote}
                  />
                )}
              </FormField>
            </div>
          ))}
        </fieldset>
      )}
      {error && <p role="alert">{error}</p>}
      {feedback}
      <div className="inquiry-workflow-actions">
        <Button type="submit" pending={pending}>
          {move ? "Confirm move" : "Save day"}
        </Button>
        <Button variant="secondary" disabled={pending} onClick={onCancel}>
          Back to planning
        </Button>
      </div>
      {pickKind && (
        <InquiryCatalogDialog
          organizerId={organizerId}
          inquiryId={inquiryId}
          pickKind={pickKind}
          onSelect={pickItem}
          onClose={() => setPickKind(undefined)}
        />
      )}
    </form>
  );
}
