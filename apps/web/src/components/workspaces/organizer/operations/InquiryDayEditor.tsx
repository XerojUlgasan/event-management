import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type SubmitEvent,
} from "react";
import { Button, FormField, Input, Textarea } from "@event-management/ui";
import {
  INQUIRY_WORKFLOW_LIMITS as limits,
  applicableInquiryDayChecks,
  eventDayPlanSchema,
  inquiryPlanningScope,
  type InquiryDayCheckGroup,
  type InquiryWorkflow,
  type InquiryWorkflowAction,
} from "@event-management/contracts/inquiry-workflow";
import {
  MAX_BOOKING_ADDON_HOURS,
  MAX_SPECIAL_REQUESTS_LENGTH,
} from "@event-management/contracts/limits/booking-requests";
import { calendarDateInTimeZone } from "@event-management/contracts/calendar-date";
import type { InquiryCatalogItem } from "@event-management/contracts/inquiry-desk";
import type { CatalogPackage } from "@event-management/contracts/catalog";
import { getBookingPackage } from "../../../../lib/data/booking-requests/packages";
import {
  localInput,
  zonedInstant,
} from "../../../../lib/utils/event-days/event-day-time";
import { InquiryCatalogDialog } from "./InquiryCatalogDialog";
import { InquiryDaySchedule, scheduleEndDate } from "./InquiryDaySchedule";
import { checkTitles } from "./InquiryPlanning";

type Day = InquiryWorkflow["days"][number];

type Service = Day["services"][number];

type PickKind = "venue" | "service" | "package";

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
  day?: Day;
  move: boolean;
  state: InquiryWorkflow;
  pending: boolean;
  feedback: ReactNode;
  onSave: (action: InquiryWorkflowAction) => void;
  onCancel: () => void;
}) {
  const zone = state.bookingTimeZone;
  const [venue, setVenue] = useState({
    id: day?.venueId ?? null,
    name: day?.venueName ?? "",
  });
  const [selectedPackage, setSelectedPackage] = useState({
    id: day?.packageId ?? null,
    name: day?.packageName ?? "",
  });
  const [services, setServices] = useState<Service[]>(day?.services ?? []);
  const [privatePackage, setPrivatePackage] = useState<CatalogPackage | null>(
    null,
  );
  const [packageError, setPackageError] = useState("");
  const [packageAttempt, setPackageAttempt] = useState(0);

  const [today] = useState(() => calendarDateInTimeZone(new Date(), zone));

  const [schedule, setSchedule] = useState(() => ({
    date: move ? "" : (day?.date ?? ""),
    start: localInput(day?.startsAt ?? null, zone).slice(11),
    end: localInput(day?.endsAt ?? null, zone).slice(11),
    endDate: !move && day?.endDate !== day?.date ? (day?.endDate ?? "") : "",
  }));

  const [pickKind, setPickKind] = useState<PickKind>();
  const pickerOpener = useRef<HTMLButtonElement>(null);
  const [error, setError] = useState("");
  const [verified, setVerified] = useState<
    Partial<Record<InquiryDayCheckGroup, boolean>>
  >({});
  const checks = applicableInquiryDayChecks({ venueId: venue.id, services });

  const times = useMemo(() => {
    try {
      return {
        startsAt: readTime(
          schedule.date,
          schedule.start,
          zone,
          day?.startsAt ?? null,
        ),
        endsAt: readTime(
          scheduleEndDate(schedule),
          schedule.end,
          zone,
          day?.endsAt ?? null,
        ),
      };
    } catch (cause) {
      return {
        error:
          cause instanceof Error ? cause.message : "Enter valid event times.",
      };
    }
  }, [schedule, zone, day?.startsAt, day?.endsAt]);

  const replacementTimesReady = Boolean(
    times.startsAt &&
    times.endsAt &&
    Date.parse(times.endsAt) > Date.parse(times.startsAt),
  );
  const hasSelection = inquiryPlanningScope({
    venueId: venue.id,
    packageId: selectedPackage.id,
    services,
  }).available;

  useEffect(() => {
    if (!day) return;

    let current = true;
    setPackageError("");
    getBookingPackage(inquiryId, day.id, true, organizerId).then(
      (result) => {
        if (current) setPrivatePackage(result.customPackage ?? null);
      },
      (cause: unknown) => {
        if (current)
          setPackageError(
            cause instanceof Error
              ? cause.message
              : "Unable to load private package.",
          );
      },
    );

    return () => {
      current = false;
    };
  }, [day?.id, inquiryId, organizerId, packageAttempt]);

  function openPicker(kind: PickKind, opener: HTMLButtonElement) {
    pickerOpener.current = opener;
    setPickKind(kind);
  }

  function closePicker() {
    setPickKind(undefined);
    requestAnimationFrame(() => pickerOpener.current?.focus());
  }

  function pickItem(item: InquiryCatalogItem) {
    if (item.kind === "venue" && item.id !== venue.id) {
      setVenue({ id: item.id, name: item.name });
      setVerified({});
    }

    if (item.kind === "package" && item.id !== selectedPackage.id) {
      setSelectedPackage({ id: item.id, name: item.name });
      setVerified({});
    }

    closePicker();
  }

  function applyServices(
    removedIds: string[],
    additions: InquiryCatalogItem[],
  ) {
    if (removedIds.length || additions.length) {
      setServices((current) => [
        ...current.filter(({ serviceId }) => !removedIds.includes(serviceId)),
        ...additions.map((item) => ({
          serviceId: item.id,
          name: item.name,
          requestedHours: null,
          notes: null,
          included: false,
        })),
      ]);
      setVerified({});
    }

    closePicker();
  }

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();

    if (pending) return;

    setError("");
    const form = new FormData(event.currentTarget);

    if (!schedule.date) {
      setError(move ? "Choose a replacement date." : "Choose an event date.");

      return;
    }

    if (times.error) {
      setError(times.error);

      return;
    }

    const { startsAt, endsAt } = times;
    const count = fieldText(form, "guestCount");

    const parsed = eventDayPlanSchema.safeParse({
      date: schedule.date,
      startsAt,
      endsAt,
      guestCount: count ? Number(count) : null,
      venueId: venue.id,
      packageId: selectedPackage.id,
      setup: fieldText(form, "setup"),
      notes: fieldText(form, "notes"),
      services: services.map(({ serviceId, requestedHours, notes }) => ({
        serviceId,
        ...(requestedHours !== null && { requestedHours }),
        ...(notes?.trim() && { notes: notes.trim() }),
      })),
    });

    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Check the day details.");

      return;
    }

    if (move && day) {
      if (!startsAt || !endsAt || checks.some((group) => !verified[group])) {
        setError(
          "Enter the replacement times and confirm every applicable check.",
        );

        return;
      }

      const result = (group: InquiryDayCheckGroup) => ({
        status: "works" as const,
        note: fieldText(form, `${group}-note`),
      });

      onSave({
        kind: "move_day",
        eventDayId: day.id,
        day: parsed.data,
        checks: {
          date_and_crew: result("date_and_crew"),
          ...(checks.includes("venue_and_setup") && {
            venue_and_setup: result("venue_and_setup"),
          }),
          ...(checks.includes("services") && { services: result("services") }),
        },
      });

      return;
    }

    onSave({ kind: "save_day", eventDayId: day?.id ?? null, day: parsed.data });
  }

  return (
    <>
      <form className="planning-day-editor" onSubmit={submit}>
        <InquiryDaySchedule
          schedule={schedule}
          today={today}
          zone={zone}
          move={move}
          disabled={pending}
          onChange={(next) => {
            setSchedule(next);
            setVerified({});
          }}
        />
        <fieldset
          disabled={pending}
          className="planning-editor-section"
          onInput={() => move && setVerified({})}
        >
          <legend>Guests</legend>
          <FormField label="Guest count">
            {(props) => (
              <Input
                {...props}
                name="guestCount"
                type="number"
                min="1"
                max="2147483647"
                step="1"
                defaultValue={day?.guestCount ?? ""}
              />
            )}
          </FormField>
        </fieldset>
        <fieldset disabled={pending} className="planning-editor-section">
          <legend>Day selections</legend>
          {(
            [
              ["package", selectedPackage, setSelectedPackage],
              ["venue", venue, setVenue],
            ] as const
          ).map(([kind, selection, setSelection]) => (
            <div
              key={kind}
              className="planning-editor-row planning-selection-row"
            >
              <div>
                <h3>{kind === "package" ? "Package" : "Venue"}</h3>
                <p>{selection.name || `No ${kind} selected`}</p>
              </div>
              <div className="inquiry-workflow-actions">
                <Button
                  variant="secondary"
                  size="small"
                  aria-haspopup="dialog"
                  onClick={(event) => openPicker(kind, event.currentTarget)}
                >
                  {selection.id ? "Change" : "Add"} {kind}
                </Button>
                {selection.id && (
                  <Button
                    variant="light"
                    size="small"
                    onClick={() => {
                      setSelection({ id: null, name: "" });
                      setVerified({});
                    }}
                  >
                    Remove {kind}
                  </Button>
                )}
              </div>
            </div>
          ))}
          {privatePackage && selectedPackage.id !== privatePackage.id && (
            <Button
              variant="secondary"
              size="small"
              onClick={() => {
                setSelectedPackage({
                  id: privatePackage.id,
                  name: privatePackage.name,
                });
                setVerified({});
              }}
            >
              Use private package: {privatePackage.name}
            </Button>
          )}
          {packageError && (
            <div role="alert">
              <p>{packageError}</p>
              <Button
                variant="secondary"
                size="small"
                onClick={() => setPackageAttempt((value) => value + 1)}
              >
                Retry loading private package
              </Button>
            </div>
          )}
          <div className="planning-editor-row planning-selection-row">
            <h3>Services</h3>
            <Button
              variant="secondary"
              size="small"
              aria-haspopup="dialog"
              onClick={(event) => openPicker("service", event.currentTarget)}
            >
              {services.length ? "Edit services" : "Add services"}
            </Button>
          </div>
          {!services.length && (
            <p className="inquiry-secondary">
              No services assigned to this day.
            </p>
          )}
          <ul className="planning-service-list">
            {services.map((service) => (
              <li key={service.serviceId} className="planning-service-editor">
                <strong>{service.name}</strong>
                <FormField label="Hours">
                  {(props) => (
                    <Input
                      {...props}
                      type="number"
                      min="1"
                      step="1"
                      max={MAX_BOOKING_ADDON_HOURS}
                      value={service.requestedHours ?? ""}
                      onChange={(event) => {
                        const value =
                          event.target.value === ""
                            ? null
                            : event.target.valueAsNumber;
                        setServices((current) =>
                          current.map((item) =>
                            item.serviceId === service.serviceId
                              ? { ...item, requestedHours: value }
                              : item,
                          ),
                        );
                        setVerified({});
                      }}
                    />
                  )}
                </FormField>
                <FormField label="Service notes">
                  {(props) => (
                    <Textarea
                      {...props}
                      rows={2}
                      maxLength={MAX_SPECIAL_REQUESTS_LENGTH}
                      value={service.notes ?? ""}
                      onChange={(event) => {
                        const value = event.target.value;
                        setServices((current) =>
                          current.map((item) =>
                            item.serviceId === service.serviceId
                              ? { ...item, notes: value }
                              : item,
                          ),
                        );
                        setVerified({});
                      }}
                    />
                  )}
                </FormField>
                <Button
                  variant="light"
                  size="small"
                  aria-label={`Remove ${service.name}`}
                  onClick={() => {
                    setServices((current) =>
                      current.filter(
                        (item) => item.serviceId !== service.serviceId,
                      ),
                    );
                    setVerified({});
                  }}
                >
                  Remove service
                </Button>
              </li>
            ))}
          </ul>
          {!move && !hasSelection && (
            <p className="inquiry-secondary">
              You can save an incomplete day and add selections later.
            </p>
          )}
          <details
            className="planning-day-notes"
            onInput={() => move && setVerified({})}
          >
            <summary>Setup arrangements and day notes</summary>
            <FormField label="Setup arrangements">
              {(props) => (
                <Textarea
                  {...props}
                  name="setup"
                  rows={2}
                  maxLength={300}
                  defaultValue={day?.setup ?? ""}
                />
              )}
            </FormField>
            <FormField label="Day notes">
              {(props) => (
                <Textarea
                  {...props}
                  name="notes"
                  rows={2}
                  maxLength={MAX_SPECIAL_REQUESTS_LENGTH}
                  defaultValue={day?.notes ?? ""}
                />
              )}
            </FormField>
          </details>
        </fieldset>
        {move && (
          <fieldset disabled={pending} className="planning-editor-section">
            <legend>Verify the replacement</legend>
            {checks.map((group) => (
              <div key={group} className="planning-move-check">
                <label>
                  <Input
                    variant="plain"
                    type="checkbox"
                    name={group}
                    required
                    disabled={!replacementTimesReady}
                    checked={verified[group] ?? false}
                    onChange={(event) => {
                      const checked = event.target.checked;
                      setVerified((current) => ({
                        ...current,
                        [group]: checked,
                      }));
                    }}
                  />{" "}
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
          <Button variant="secondary" disabled={pending} onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" pending={pending}>
            {move ? "Confirm move" : day ? "Save changes" : "Add event day"}
          </Button>
        </div>
      </form>
      {pickKind === "package" && (
        <InquiryCatalogDialog
          organizerId={organizerId}
          inquiryId={inquiryId}
          pickKind="package"
          onSelect={pickItem}
          onClose={closePicker}
        />
      )}
      {(pickKind === "venue" || pickKind === "service") && (
        <InquiryCatalogDialog
          organizerId={organizerId}
          inquiryId={inquiryId}
          dayLabel={schedule.date}
          onClose={closePicker}
          daySelection={
            pickKind === "venue"
              ? { kind: "venue", selectedId: venue.id, select: pickItem }
              : {
                  kind: "service",
                  selectedIds: services.map(({ serviceId }) => serviceId),
                  customCount: 0,
                  apply: applyServices,
                }
          }
        />
      )}
    </>
  );
}
