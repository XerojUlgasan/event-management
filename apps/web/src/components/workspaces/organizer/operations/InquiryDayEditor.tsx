import { calendarDateInTimeZone } from "@event-management/contracts/calendar-date";
import { formatEnPh } from "../../../../lib/utils/formatting/dates";
import { InquiryDatePicker } from "../../../booking-requests/InquiryDatePicker";
import { InquiryCatalogThumbnail } from "../../../booking-requests/InquiryCatalogThumbnail";
import { ClockField, durations, CatalogExamples } from "./InquiryDayFields";
import "../../../../styles/workspaces/organizer/inquiry-day-editor.css";
import { useEffect, useState, type ReactNode, type SubmitEvent } from "react";
import { Button, FormField, Input, InputGroup } from "@event-management/ui";
import { BookingNoteField } from "../../../booking-requests/BookingNoteField";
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
  MAX_SPECIAL_REQUESTS_LENGTH,
} from "@event-management/contracts/limits/booking-requests";
import type { InquiryCatalogItem } from "@event-management/contracts/inquiry-desk";
import type { CatalogPackage } from "@event-management/contracts/catalog";
import { getBookingPackage } from "../../../../lib/data/booking-requests/packages";
import {
  localInput,
  zonedInstant,
} from "../../../../lib/utils/event-days/event-day-time";
import { InquiryCatalogDialog } from "./InquiryCatalogDialog";
import { checkTitles } from "./InquiryPlanning";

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
  const today = calendarDateInTimeZone(new Date(), zone);
  const [date, setDate] = useState(move ? "" : (day?.date ?? ""));
  const [endDate, setEndDate] = useState(
    move ? "" : localInput(day?.endsAt ?? null, zone).slice(0, 10) || date,
  );
  const [start, setStart] = useState(
    localInput(day?.startsAt ?? null, zone).slice(11),
  );
  const [end, setEnd] = useState(
    localInput(day?.endsAt ?? null, zone).slice(11),
  );
  const [note, setNote] = useState(day?.notes ?? "");
  const [catalog, setCatalog] = useState<Record<string, InquiryCatalogItem>>(
    {},
  );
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

  const range = date !== endDate;

  const label = (value: string) =>
    value
      ? formatEnPh(new Date(value), {
          timeZone: "UTC",
          month: "short",
          day: "numeric",
          year:
            date.slice(0, 4) !== endDate.slice(0, 4) ? "numeric" : undefined,
        })
      : "";

  const dateLabel = range ? label(date) + " – " + label(endDate) : label(date);
  function changeDates(next: string, reset = false) {
    if (reset || range || next <= date || !date) setDate(next);

    setEndDate(next);
    setVerified({});
    setError("");
  }
  let startsAt: string | null = null;
  let endsAt: string | null = null;
  let timeError = "";

  if (date) {
    try {
      startsAt = readTime(date, start, zone, day?.startsAt ?? null);
      endsAt = readTime(endDate, end, zone, day?.endsAt ?? null);

      if (range && !end)
        timeError = "Enter an end time for the selected end date.";

      if (startsAt && endsAt && Date.parse(endsAt) <= Date.parse(startsAt))
        timeError =
          "End must follow start. Select a later date for overnight events.";
    } catch (cause) {
      timeError =
        cause instanceof Error ? cause.message : "Enter valid event times.";
    }
  }

  const minutes =
    startsAt && endsAt && !timeError
      ? Math.round((Date.parse(endsAt) - Date.parse(startsAt)) / 60000)
      : 0;
  const replacementTimesReady = Boolean(startsAt && endsAt && !timeError);
  function remember(items: InquiryCatalogItem[]) {
    setCatalog((current) => ({
      ...current,
      ...Object.fromEntries(items.map((item) => [item.id, item])),
    }));
    setVerified({});
    setPickKind(undefined);
  }
  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();

    if (pending) return;

    setError("");

    if (!date) {
      setError("Select an event date.");

      return;
    }

    if (timeError) return;

    const form = new FormData(event.currentTarget);
    const count = fieldText(form, "guestCount");

    const parsed = eventDayPlanSchema.safeParse({
      date,
      startsAt,
      endsAt,
      guestCount: count ? Number(count) : null,
      venueId: venue.id,
      packageId: selectedPackage.id,
      setup: day?.setup ?? null,
      notes: note.trim() || null,
      services: services.map(
        ({ serviceId, requestedHours, requestedPax, notes }) => ({
          serviceId,
          ...(requestedHours !== null && { requestedHours }),
          ...(requestedPax != null && { requestedPax }),
          ...(notes?.trim() && { notes: notes.trim() }),
        }),
      ),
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

  const context = { organizerId, inquiryId };
  function addTile(kind: "package" | "venue" | "service") {
    return (
      <Button
        variant="secondary"
        className="inquiry-inline-empty-tile"
        icon="plus"
        aria-haspopup="dialog"
        onClick={() => setPickKind(kind)}
      >
        Add {kind === "service" ? "services" : kind}
        <CatalogExamples {...context} kind={kind} />
      </Button>
    );
  }
  function selectedTile(kind: "venue" | "package") {
    const selected = kind === "venue" ? venue : selectedPackage;

    if (!selected.id) return addTile(kind);

    return (
      <>
        <div className="day-field-row">
          <strong>{kind === "venue" ? "Venue" : "Package"}</strong>
          <Button
            variant="link"
            size="small"
            aria-label={"Change " + kind}
            aria-haspopup="dialog"
            onClick={() => setPickKind(kind)}
          >
            Change
          </Button>
        </div>
        <div className="inquiry-inline-tile">
          <InquiryCatalogThumbnail
            {...context}
            {...(kind === "package"
              ? { kind, eventDayId: day?.id ?? "" }
              : { kind })}
            id={selected.id}
            name={selected.name}
            item={catalog[selected.id]}
          />
          <strong>{selected.name}</strong>
          <Button
            variant="plain"
            size="icon"
            icon="close"
            aria-label={"Remove " + kind}
            onClick={() => {
              const clear = kind === "venue" ? setVenue : setSelectedPackage;
              clear({ id: null, name: "" });
              setVerified({});
            }}
          />
        </div>
      </>
    );
  }

  return (
    <form className="planning-day-editor event-day-form" onSubmit={submit}>
      <fieldset disabled={pending} className="day-fields">
        <div className="booking-note-row">
          <h2>
            {move ? "Move event day" : day ? "Edit event day" : "Add event day"}
          </h2>
          <BookingNoteField
            label="Note (optional)"
            maxLength={MAX_SPECIAL_REQUESTS_LENGTH}
            placeholder="Add a note for this date…"
            value={note}
            onChange={(value) => {
              setNote(value);
              setVerified({});
            }}
          />
        </div>
        {move && day && <p>Moving from {label(day.date)}</p>}
        <div className="day-schedule">
          <div className="day-calendar">
            <InquiryDatePicker
              date={date}
              today={today}
              label="Event dates"
              name="date"
              range={{
                end: endDate,
                label: dateLabel,
                initialMonth: day?.date ?? today,
                onShortcut: (value) => changeDates(value, true),
              }}
              onChange={changeDates}
            />
            <p>
              {range
                ? "Select a date to start a new range."
                : date
                  ? "Select a later date if the event ends another day."
                  : "Select the event date."}
            </p>
          </div>
          <div className="day-times">
            {(["start", "end"] as const).map((field) => (
              <ClockField
                key={field}
                field={field}
                dateLabel={label(field === "start" ? date : endDate)}
                readOnly={false}
                value={field === "start" ? start : end}
                onChange={(value) => {
                  if (field === "start") setStart(value);
                  else setEnd(value);

                  setVerified({});
                  setError("");
                }}
              />
            ))}
            <div>
              <div className="day-field-row">
                <strong>Duration</strong>
                <output>
                  {minutes > 0 &&
                    [
                      Math.floor(minutes / 60)
                        ? Math.floor(minutes / 60) + " hr"
                        : "",
                      minutes % 60 ? (minutes % 60) + " min" : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                </output>
              </div>
              <div
                className="inquiry-inline-options"
                role="group"
                aria-label="Set end time by duration"
              >
                {durations.map((hours) => (
                  <Button
                    key={hours}
                    variant="secondary"
                    size="small"
                    disabled={!startsAt}
                    aria-pressed={minutes === hours * 60}
                    onClick={() => {
                      if (!startsAt) return;

                      const next = localInput(
                        new Date(
                          Date.parse(startsAt) + hours * 3600000,
                        ).toISOString(),
                        zone,
                      );
                      setEnd(next.slice(11));
                      setEndDate(next.slice(0, 10));
                      setVerified({});
                      setError("");
                    }}
                  >
                    {hours} hr
                  </Button>
                ))}
              </div>
            </div>
            <div className="day-field-row">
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
                    onChange={() => setVerified({})}
                  />
                )}
              </FormField>
              <small>{zone}</small>
            </div>
            {timeError && <p role="alert">{timeError}</p>}
          </div>
        </div>
        <div className="inquiry-inline-catalog day-catalog">
          <section>{selectedTile("venue")}</section>
          <section>
            {selectedTile("package")}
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
          </section>
          <section>
            {services.length === 0 ? (
              addTile("service")
            ) : (
              <div className="day-field-row">
                <strong>Services</strong>
                <Button
                  variant="link"
                  size="small"
                  aria-label="Change services"
                  onClick={() => setPickKind("service")}
                >
                  Change
                </Button>
              </div>
            )}
            {services.map((service) => (
              <div className="planning-service-editor" key={service.serviceId}>
                <div className="inquiry-inline-tile day-service-fields">
                  <InquiryCatalogThumbnail
                    {...context}
                    kind="service"
                    name={service.name}
                    id={service.serviceId}
                    item={catalog[service.serviceId]}
                  />
                  <strong>{service.name}</strong>
                  <div className="inquiry-inline-service-fields">
                    <FormField
                      label={`Hours for ${service.name}`}
                      className="inquiry-inline-service-field"
                    >
                      {(props) => (
                        <InputGroup trailing={<span>hrs</span>}>
                          <Input
                            {...props}
                            variant="plain"
                            type="number"
                            min="0"
                            step="any"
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
                        </InputGroup>
                      )}
                    </FormField>
                    <FormField
                      label={`Guests for ${service.name}`}
                      className="inquiry-inline-service-field"
                    >
                      {(props) => (
                        <InputGroup trailing={<span>guests</span>}>
                          <Input
                            {...props}
                            variant="plain"
                            type="number"
                            min="1"
                            step="1"
                            max="2147483647"
                            value={service.requestedPax ?? ""}
                            onChange={(event) => {
                              const value =
                                event.target.value === ""
                                  ? null
                                  : event.target.valueAsNumber;
                              setServices((current) =>
                                current.map((item) =>
                                  item.serviceId === service.serviceId
                                    ? { ...item, requestedPax: value }
                                    : item,
                                ),
                              );
                              setVerified({});
                            }}
                          />
                        </InputGroup>
                      )}
                    </FormField>
                  </div>
                  <BookingNoteField
                    subject={service.name}
                    name={`service-note-${service.serviceId}`}
                    label="Service notes"
                    maxLength={MAX_SPECIAL_REQUESTS_LENGTH}
                    value={service.notes ?? ""}
                    onChange={(notes) => {
                      setServices((current) =>
                        current.map((item) =>
                          item.serviceId === service.serviceId
                            ? { ...item, notes }
                            : item,
                        ),
                      );
                      setVerified({});
                    }}
                  />
                  <Button
                    variant="plain"
                    size="icon"
                    icon="close"
                    aria-label={"Remove " + service.name}
                    onClick={() => {
                      setServices((current) =>
                        current.filter(
                          (item) => item.serviceId !== service.serviceId,
                        ),
                      );
                      setVerified({});
                    }}
                  />
                </div>
              </div>
            ))}
          </section>
        </div>
      </fieldset>
      {move && (
        <fieldset disabled={pending} className="planning-editor-section">
          <legend>Verify the replacement</legend>
          {checks.map((group) => (
            <div key={group} className="planning-move-check booking-note-row">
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
              <BookingNoteField
                subject={`the ${checkTitles[group]} check`}
                label={`${checkTitles[group]} note (private, optional)`}
                name={`${group}-note`}
                maxLength={limits.staffNote}
              />
            </div>
          ))}
        </fieldset>
      )}
      {error && <p role="alert">{error}</p>}
      {feedback}
      <div className="inquiry-workflow-actions day-actions">
        <Button variant="secondary" disabled={pending} onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" pending={pending}>
          {move ? "Confirm move" : day ? "Save changes" : "Add event day"}
        </Button>
      </div>
      {pickKind === "package" && (
        <InquiryCatalogDialog
          {...context}
          pickKind="package"
          onSelect={(item) => {
            setSelectedPackage({ id: item.id, name: item.name });
            remember([item]);
          }}
          onClose={() => setPickKind(undefined)}
        />
      )}
      {(pickKind === "venue" || pickKind === "service") && (
        <InquiryCatalogDialog
          {...context}
          dayLabel={dateLabel}
          onClose={() => setPickKind(undefined)}
          daySelection={
            pickKind === "venue"
              ? {
                  kind: "venue",
                  selectedId: venue.id,
                  select: (item) => {
                    setVenue({ id: item.id, name: item.name });
                    remember([item]);
                  },
                }
              : {
                  kind: "service",
                  selectedIds: services.map((s) => s.serviceId),
                  customCount: 0,
                  apply: (removed, added) => {
                    setServices((current) => [
                      ...current.filter((s) => !removed.includes(s.serviceId)),
                      ...added.map((item) => ({
                        serviceId: item.id,
                        name: item.name,
                        requestedHours: null,
                        requestedPax: null,
                        notes: null,
                        included: false,
                      })),
                    ]);
                    remember(added);
                  },
                }
          }
        />
      )}
    </form>
  );
}
