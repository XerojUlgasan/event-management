import { useEffect, useState, type ReactNode, type SubmitEvent } from "react";
import { calendarDateInTimeZone } from "@event-management/contracts/calendar-date";
import {
  Button,
  CatalogThumbnail,
  FormField,
  Icon,
  Input,
  Textarea,
  type IconName,
} from "@event-management/ui";
import {
  INQUIRY_WORKFLOW_LIMITS as limits,
  applicableInquiryDayChecks,
  eventDayPlanSchema,
  type InquiryDayCheckGroup,
  type InquiryWorkflow,
  type InquiryWorkflowAction,
} from "@event-management/contracts/inquiry-workflow";
import {
  MAX_BOOKING_ADDON_HOURS,
  MAX_BOOKING_ADDON_SERVICES,
  MAX_SPECIAL_REQUESTS_LENGTH,
} from "@event-management/contracts/limits/booking-requests";
import { MAX_CATALOG_SEARCH_LENGTH } from "@event-management/contracts/limits/catalog";
import type { InquiryCatalogItem } from "@event-management/contracts/inquiry-desk";
import type { CatalogPackage } from "@event-management/contracts/catalog";
import { getInquiryCatalog } from "../../../../lib/data/booking-requests/organizer-operations";
import { catalogMediaSrc } from "../../../../lib/data/catalog/media";
import { getBookingPackage } from "../../../../lib/data/booking-requests/packages";
import {
  localInput,
  zonedInstant,
} from "../../../../lib/utils/event-days/event-day-time";
import { InquiryCatalogDialog } from "./InquiryCatalogDialog";
import { InquiryDatePicker } from "./InquiryConsultations";
import { InquiryTimePicker } from "./InquiryTimePicker";
import { checkTitles } from "./InquiryPlanning";

const startTimeChoices = ["09:00", "12:00", "15:00", "18:00", "19:00", "20:00"];

const endTimeChoices = ["21:00", "22:00", "23:00", "00:00", "01:00", "02:00"];

type Day = InquiryWorkflow["days"][number];

type Service = Day["services"][number];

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

function PlanningCatalogArtwork({
  icon,
  photo,
}: {
  icon: IconName;
  photo?: string | null;
}) {
  return (
    <span className="planning-catalog-icon" aria-hidden="true">
      <Icon name={icon} size={19} />
      {photo && <CatalogThumbnail src={catalogMediaSrc(photo)} />}
    </span>
  );
}

function PlanningCatalogRow({
  icon,
  label,
  selection,
  photo,
  empty,
  children,
}: {
  icon: IconName;
  label: string;
  selection?: string;
  photo?: string | null;
  empty: string;
  children: ReactNode;
}) {
  return (
    <div className="planning-catalog-row" data-selected={Boolean(selection)}>
      <div className="planning-catalog-summary">
        <PlanningCatalogArtwork icon={icon} photo={photo} />
        <div>
          <h3>{label}</h3>
          <p className="planning-catalog-value">{selection || empty}</p>
        </div>
      </div>
      <div className="planning-catalog-actions">{children}</div>
    </div>
  );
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
  const [photos, setPhotos] = useState<Record<string, string | null>>({});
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
    endDate:
      move || !day?.endDate || day.endDate === day.date ? "" : day.endDate,
  }));

  const [pickKind, setPickKind] = useState<"venue" | "service" | "package">();
  const [error, setError] = useState("");
  const [verified, setVerified] = useState<
    Partial<Record<InquiryDayCheckGroup, boolean>>
  >({});
  const checks = applicableInquiryDayChecks({ venueId: venue.id, services });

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

  useEffect(() => {
    if (!day) return;

    let active = true;

    const selections = [
      { kind: "venue" as const, id: day.venueId, name: day.venueName },
      { kind: "package" as const, id: day.packageId, name: day.packageName },
      ...day.services.map(({ serviceId, name }) => ({
        kind: "service" as const,
        id: serviceId,
        name,
      })),
    ];

    for (const { kind, id, name } of selections) {
      if (!id || !name) continue;

      getInquiryCatalog(
        organizerId,
        inquiryId,
        kind,
        name.slice(0, MAX_CATALOG_SEARCH_LENGTH),
      ).then(
        ({ items }) => {
          const preview = items.find((item) => item.id === id);

          if (active && preview)
            setPhotos((current) => ({ [id]: preview.photoUrl, ...current }));
        },
        () => undefined,
      );
    }

    return () => {
      active = false;
    };
  }, [day, inquiryId, organizerId]);

  function pickItem(item: InquiryCatalogItem) {
    setPhotos((current) => ({ ...current, [item.id]: item.photoUrl }));
    setVerified({});

    if (item.kind === "venue") setVenue({ id: item.id, name: item.name });

    if (item.kind === "package")
      setSelectedPackage({ id: item.id, name: item.name });

    if (
      item.kind === "service" &&
      !services.some((service) => service.serviceId === item.id) &&
      services.length < MAX_BOOKING_ADDON_SERVICES
    )
      setServices((current) => [
        ...current,
        {
          serviceId: item.id,
          name: item.name,
          requestedHours: null,
          notes: null,
          included: false,
        },
      ]);

    setPickKind(undefined);
  }

  function updateSchedule(field: keyof typeof schedule, value: string) {
    setSchedule((current) => ({ ...current, [field]: value }));

    if (move) setVerified({});
  }

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();

    if (pending) return;

    setError("");
    const form = new FormData(event.currentTarget);
    const { date, start, end } = schedule;
    const endDate = schedule.endDate || date;

    if (!date) {
      setError(move ? "Choose a replacement date." : "Choose an event date.");
      event.currentTarget
        .querySelector<HTMLButtonElement>(".planning-schedule-date button")
        ?.focus();

      return;
    }

    let startsAt: string | null;
    let endsAt: string | null;

    try {
      startsAt = readTime(date, start, zone, day?.startsAt ?? null);
      endsAt = readTime(endDate, end, zone, day?.endsAt ?? null);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Enter valid event times.",
      );

      return;
    }

    const count = fieldText(form, "guestCount");

    const parsed = eventDayPlanSchema.safeParse({
      date,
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

  let replacementTimesReady = false;

  if (move && schedule.date && schedule.start && schedule.end) {
    try {
      const start = zonedInstant(`${schedule.date}T${schedule.start}`, zone);
      const end = zonedInstant(
        `${schedule.endDate || schedule.date}T${schedule.end}`,
        zone,
      );
      replacementTimesReady = Date.parse(end) > Date.parse(start);
    } catch {
      // The save handler reports invalid local times.
    }
  }

  const editor = (
    <form className="planning-day-editor" onSubmit={submit}>
      <fieldset disabled={pending} className="planning-editor-section">
        <legend>Date and time</legend>
        <p className="inquiry-secondary">All times use {zone}.</p>
        <div className="planning-schedule">
          <div className="planning-schedule-date">
            <InquiryDatePicker
              date={schedule.date}
              today={today}
              name="date"
              label={move ? "Replacement date" : "Event date"}
              presentation="inline"
              onChange={(date) => updateSchedule("date", date)}
            />
            <InquiryDatePicker
              date={schedule.endDate}
              today={today}
              name="endDate"
              label="End date"
              presentation="disclosure"
              clearable
              onChange={(date) => updateSchedule("endDate", date)}
            />
            <p className="inquiry-secondary">
              Choose an end date when the event ends after midnight.
            </p>
          </div>
          <div className="planning-schedule-time">
            <InquiryTimePicker
              label="Start time"
              name="start"
              time={schedule.start}
              choices={startTimeChoices}
              required={move}
              onChange={(time) => updateSchedule("start", time)}
            />
            <InquiryTimePicker
              label="End time"
              name="end"
              time={schedule.end}
              choices={endTimeChoices}
              required={move}
              onChange={(time) => updateSchedule("end", time)}
            />
          </div>
        </div>
        <div className="planning-schedule-guests">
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
        </div>
      </fieldset>
      <fieldset disabled={pending} className="planning-arrangements">
        <legend>Event arrangements</legend>
        <div className="planning-catalog-list">
          <PlanningCatalogRow
            icon="location"
            label="Venue"
            selection={venue.name}
            photo={venue.id ? photos[venue.id] : undefined}
            empty="No venue selected"
          >
            <Button
              variant="secondary"
              size="small"
              icon={venue.id ? "edit" : "plus"}
              onClick={() => setPickKind("venue")}
            >
              Choose catalog venue
            </Button>
            {venue.id && (
              <Button
                variant="light"
                size="small"
                onClick={() => {
                  setVenue({ id: null, name: "" });
                  setVerified({});
                }}
              >
                Remove venue
              </Button>
            )}
          </PlanningCatalogRow>
          <PlanningCatalogRow
            icon="box"
            label="Package"
            selection={selectedPackage.name}
            photo={
              selectedPackage.id && privatePackage?.id === selectedPackage.id
                ? privatePackage.imageUrl
                : selectedPackage.id
                  ? photos[selectedPackage.id]
                  : undefined
            }
            empty="No package selected"
          >
            <Button
              variant="secondary"
              size="small"
              icon={selectedPackage.id ? "edit" : "plus"}
              onClick={() => setPickKind("package")}
            >
              Choose catalog package
            </Button>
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
            {selectedPackage.id && (
              <Button
                variant="light"
                size="small"
                onClick={() => {
                  setSelectedPackage({ id: null, name: "" });
                  setVerified({});
                }}
              >
                Remove package
              </Button>
            )}
          </PlanningCatalogRow>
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

          <PlanningCatalogRow
            icon="clipboard"
            label="Day services"
            selection={
              services.length ? `${services.length} selected` : undefined
            }
            empty="No services selected"
          >
            <Button
              variant="secondary"
              size="small"
              icon="plus"
              disabled={services.length >= MAX_BOOKING_ADDON_SERVICES}
              onClick={() => setPickKind("service")}
            >
              Choose catalog service
            </Button>
          </PlanningCatalogRow>
        </div>
        {services.length > 0 && (
          <ul
            className="planning-selected-services"
            aria-label="Selected services"
          >
            {services.map((service) => (
              <li key={service.serviceId} className="planning-service-editor">
                <div className="planning-service-header">
                  <div className="planning-catalog-summary">
                    <PlanningCatalogArtwork
                      icon="clipboard"
                      photo={photos[service.serviceId]}
                    />
                    <strong>{service.name}</strong>
                  </div>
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
                </div>
                <div className="planning-service-fields">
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
                </div>
              </li>
            ))}
          </ul>
        )}
      </fieldset>
      <fieldset
        disabled={pending}
        className="planning-setup-notes"
        onInput={() => move && setVerified({})}
      >
        <legend>Setup and notes</legend>
        <div className="planning-setup-fields">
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
        </div>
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
      <div className="planning-day-save">
        <Button variant="secondary" disabled={pending} onClick={onCancel}>
          Back to planning
        </Button>
        <Button type="submit" pending={pending}>
          {move ? "Confirm move" : "Save day"}
        </Button>
      </div>
    </form>
  );

  return (
    <>
      {editor}
      {pickKind && (
        <InquiryCatalogDialog
          organizerId={organizerId}
          inquiryId={inquiryId}
          dayLabel={
            move ? "Move event day" : day ? "Edit event day" : "Add event day"
          }
          daySelection={{
            kind: pickKind,
            selectedId:
              pickKind === "venue"
                ? venue.id
                : pickKind === "package"
                  ? selectedPackage.id
                  : null,
            select: pickItem,
          }}
          onClose={() => setPickKind(undefined)}
        />
      )}
    </>
  );
}
