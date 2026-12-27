import "../../../../styles/booking-requests/booking-flow-dialog.css";
import { calendarDateInTimeZone } from "@event-management/contracts/calendar-date";
import { formatEnPh } from "../../../../lib/utils/formatting/dates";
import { InquiryDatePicker } from "../../../booking-requests/InquiryDatePicker";
import { InquiryCatalogThumbnail } from "../../../booking-requests/InquiryCatalogThumbnail";
import { InquiryServiceRow } from "./InquiryServiceRow";
import "../../../../styles/workspaces/organizer/inquiry-day-editor.css";
import "../../../../styles/workspaces/organizer/inquiry-planning.css";
import {
  useEffect,
  useImperativeHandle,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type Ref,
  type SubmitEvent,
} from "react";
import {
  Button,
  Dialog,
  FormField,
  Input,
  Textarea,
} from "@event-management/ui";
import {
  eventDayPlanSchema,
  type InquiryWorkflow,
  type InquiryWorkflowAction,
} from "@event-management/contracts/inquiry-workflow";
import { MAX_SPECIAL_REQUESTS_LENGTH } from "@event-management/contracts/limits/booking-requests";
import type { InquiryCatalogItem } from "@event-management/contracts/inquiry-desk";
import type { CatalogPackage } from "@event-management/contracts/catalog";
import { getBookingPackage } from "../../../../lib/data/booking-requests/packages";
import {
  localInput,
  zonedInstant,
} from "../../../../lib/utils/event-days/event-day-time";
import { InquiryCatalogDialog } from "./InquiryCatalogDialog";
import { focusPlanningControl } from "./planning-focus";

const durations = [2, 3, 4, 6];

export type DayEditorNavigation = {
  requestLeave: (proceed: () => void) => void;
};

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
  navigationRef,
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
  navigationRef?: Ref<DayEditorNavigation>;
}) {
  const zone = state.bookingTimeZone;
  const timeErrorId = useId();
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
  const pickerOpener = useRef<HTMLElement | null>(null);
  const [error, setError] = useState("");
  const [guests, setGuests] = useState(String(day?.guestCount ?? ""));
  const [dirty, setDirty] = useState(false);
  const [dateRequired, setDateRequired] = useState(false);

  const [discard, setDiscard] = useState<{ proceed: () => void }>();
  const heading = useRef<HTMLHeadingElement>(null);
  const calendarError = useRef<HTMLParagraphElement>(null);
  const endField = useRef<HTMLInputElement>(null);
  const opener = useRef(
    typeof document === "undefined" ? null : document.activeElement,
  );

  useLayoutEffect(() => {
    if (dateRequired) calendarError.current?.focus();
  }, [dateRequired]);

  function requestLeave(proceed: () => void) {
    if (pending) return;

    if (dirty) setDiscard({ proceed });
    else proceed();
  }

  useImperativeHandle(navigationRef, () => ({
    requestLeave: (proceed) =>
      requestLeave(() => {
        onCancel();
        proceed();
      }),
  }));

  useLayoutEffect(() => {
    const trigger = opener.current;
    heading.current?.focus();

    return () => {
      if (trigger instanceof HTMLElement && trigger.isConnected)
        trigger.focus();
    };
  }, []);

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
    setDateRequired(false);
    setDirty(true);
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
  function openPicker(
    kind: NonNullable<typeof pickKind>,
    trigger: HTMLElement,
  ) {
    pickerOpener.current = trigger;
    setPickKind(kind);
  }

  function closePicker() {
    const trigger = pickerOpener.current;
    setPickKind(undefined);

    requestAnimationFrame(() => {
      if (!focusPlanningControl(trigger)) heading.current?.focus();
    });
  }

  function remember(items: InquiryCatalogItem[]) {
    setCatalog((current) => ({
      ...current,
      ...Object.fromEntries(items.map((item) => [item.id, item])),
    }));
    setDirty(true);
    closePicker();
  }
  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();

    if (pending) return;

    setError("");

    if (!date) {
      setDateRequired(true);

      return;
    }

    if (timeError) {
      endField.current?.focus();

      return;
    }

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
      if (!startsAt || !endsAt) {
        setError("Enter the replacement start and end times.");

        return;
      }

      onSave({ kind: "move_day", eventDayId: day.id, day: parsed.data });

      return;
    }

    onSave({ kind: "save_day", eventDayId: day?.id ?? null, day: parsed.data });
  }

  const context = { organizerId, inquiryId };
  const dayTitle =
    day &&
    formatEnPh(new Date(day.date), {
      day: "numeric",
      month: "long",
      weekday: "long",
      timeZone: "UTC",
    });

  const confirmed =
    day &&
    state.dayDecisions.some(
      ({ eventDayId, confirmedAt }) => eventDayId === day.id && confirmedAt,
    );

  function selection(kind: "package" | "venue") {
    const selected = kind === "package" ? selectedPackage : venue;
    const change = kind === "package" ? setSelectedPackage : setVenue;

    return (
      <section className="planning-editor-selection">
        <h3>{kind === "package" ? "Package" : "Venue"}</h3>
        {selected.id ? (
          <div className="planning-catalog-card">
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
              variant="secondary"
              size="icon"
              icon="edit"
              aria-label={`Replace ${kind} ${selected.name}`}
              onClick={(event) => openPicker(kind, event.currentTarget)}
            />
            <Button
              variant="secondary"
              size="icon"
              icon="trash"
              aria-label={`Remove ${kind} ${selected.name}`}
              onClick={() => {
                setDirty(true);
                change({ id: null, name: "" });
              }}
            />
          </div>
        ) : (
          <Button
            variant="secondary"
            className="planning-add-catalog"
            icon="plus"
            aria-haspopup="dialog"
            onClick={(event) => openPicker(kind, event.currentTarget)}
          >
            Add {kind}
          </Button>
        )}
        {kind === "package" &&
          privatePackage &&
          privatePackage.id !== selected.id && (
            <Button
              variant="secondary"
              size="small"
              onClick={() => {
                setDirty(true);
                setSelectedPackage({
                  id: privatePackage.id,
                  name: privatePackage.name,
                });
              }}
            >
              Use private package
            </Button>
          )}
        {kind === "package" && packageError && (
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
    );
  }

  return (
    <>
      <form
        className="planning-day-editor"
        onSubmit={submit}
        onChange={() => setDirty(true)}
      >
        <header>
          <h2 ref={heading} tabIndex={-1}>
            {move
              ? `Move ${dayTitle}`
              : day
                ? `Edit ${dayTitle}`
                : "Add event day"}
          </h2>
          {move ? (
            <p className="planning-muted">
              Moving schedules the new date right away.
            </p>
          ) : (
            confirmed && (
              <p className="planning-muted">
                Saving a change asks you to confirm this day again.
              </p>
            )
          )}
        </header>
        <fieldset disabled={pending} className="planning-editor-fields">
          <div className="planning-editor-schedule">
            <div className="planning-editor-calendar">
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
              {dateRequired && (
                <p
                  className="planning-validation"
                  ref={calendarError}
                  role="alert"
                  tabIndex={-1}
                >
                  Select an event date.
                </p>
              )}
              <p className="planning-muted">
                {range
                  ? "Select a date to start a new range."
                  : date
                    ? "Select a later date if the event ends another day."
                    : "Select the event date."}
              </p>
            </div>
            <div className="planning-editor-timing">
              <div className="planning-editor-pair">
                <FormField
                  label="Start time"
                  description={range ? label(date) : undefined}
                >
                  {(field) => (
                    <Input
                      {...field}
                      type="time"
                      name="start"
                      value={start}
                      onChange={(event) => setStart(event.target.value)}
                    />
                  )}
                </FormField>
                <FormField
                  label="End time"
                  description={range ? label(endDate) : undefined}
                >
                  {(field) => (
                    <Input
                      {...field}
                      ref={endField}
                      type="time"
                      name="end"
                      aria-invalid={!!timeError}
                      aria-describedby={
                        [field["aria-describedby"], timeError && timeErrorId]
                          .filter(Boolean)
                          .join(" ") || undefined
                      }
                      value={end}
                      onChange={(event) => setEnd(event.target.value)}
                    />
                  )}
                </FormField>
              </div>
              {timeError && (
                <p
                  id={timeErrorId}
                  className="planning-validation"
                  role="alert"
                >
                  {timeError}
                </p>
              )}
              <div className="planning-duration">
                <strong>Duration</strong>
                <div role="group" aria-label="Set end time by duration">
                  {durations.map((hours) => (
                    <Button
                      key={hours}
                      variant="secondary"
                      aria-pressed={minutes === hours * 60}
                      disabled={!startsAt}
                      onClick={() => {
                        if (!startsAt) return;

                        const next = localInput(
                          new Date(
                            Date.parse(startsAt) + hours * 3_600_000,
                          ).toISOString(),
                          zone,
                        );
                        setEnd(next.slice(11));
                        setEndDate(next.slice(0, 10));
                        setDirty(true);
                      }}
                    >
                      {hours} hr
                    </Button>
                  ))}
                </div>
              </div>
              <div className="planning-editor-pair">
                <FormField label="Guests">
                  {(field) => (
                    <Input
                      {...field}
                      type="number"
                      name="guestCount"
                      min="1"
                      max="2147483647"
                      value={guests}
                      onChange={(event) => setGuests(event.target.value)}
                    />
                  )}
                </FormField>
                <div className="ui-field planning-editor-zone">
                  <span>Time zone</span>
                  <span className="planning-editor-zone-value">
                    {zone === "Asia/Manila" ? "Manila time" : zone}
                  </span>
                </div>
              </div>
              <FormField label="Note (optional)">
                {(field) => (
                  <Textarea
                    {...field}
                    rows={3}
                    maxLength={MAX_SPECIAL_REQUESTS_LENGTH}
                    value={note}
                    onChange={(event) => setNote(event.target.value)}
                  />
                )}
              </FormField>
            </div>
          </div>
          <div className="planning-catalog-pair">
            {selection("package")}
            {selection("venue")}
          </div>
          <section>
            <h3>Services</h3>
            {services.length > 0 && (
              <ul className="planning-editor-services">
                {services.map((service) => (
                  <InquiryServiceRow
                    key={service.serviceId}
                    {...context}
                    service={service}
                    item={catalog[service.serviceId]}
                    onChange={(patch) => {
                      setDirty(true);
                      setServices((current) =>
                        current.map((item) =>
                          item.serviceId === service.serviceId
                            ? { ...item, ...patch }
                            : item,
                        ),
                      );
                    }}
                    onRemove={() => {
                      setDirty(true);
                      setServices((current) =>
                        current.filter(
                          (item) => item.serviceId !== service.serviceId,
                        ),
                      );
                    }}
                  />
                ))}
              </ul>
            )}
            <Button
              variant="secondary"
              icon="plus"
              className="planning-add-catalog"
              aria-haspopup="dialog"
              onClick={(event) => openPicker("service", event.currentTarget)}
            >
              Add services
            </Button>
          </section>
        </fieldset>
        {error && <p role="alert">{error}</p>}
        {feedback}
        <div className="planning-editor-footer">
          <Button
            variant="secondary"
            disabled={pending}
            onClick={() => requestLeave(onCancel)}
          >
            Cancel
          </Button>
          <Button type="submit" pending={pending}>
            {move ? "Move day" : day ? "Save changes" : "Add day"}
          </Button>
        </div>
      </form>
      {pickKind && (
        <InquiryCatalogDialog
          {...context}
          dayLabel={dateLabel}
          onClose={closePicker}
          daySelection={
            pickKind === "service"
              ? {
                  kind: "service",
                  selectedIds: services.map(({ serviceId }) => serviceId),
                  customCount: 0,
                  apply: (removed, added) => {
                    if (removed.length || added.length) {
                      setServices((current) => [
                        ...current.filter(
                          ({ serviceId }) => !removed.includes(serviceId),
                        ),
                        ...added.map(({ id, name }) => ({
                          serviceId: id,
                          name,
                          requestedHours: null,
                          requestedPax: null,
                          notes: null,
                          included: false,
                          includedPax: null,
                          includedMinutes: null,
                          maximumPax: null,
                          maximumMinutes: null,
                        })),
                      ]);
                    }

                    remember(added);
                  },
                }
              : {
                  kind: pickKind,
                  selectedId: (pickKind === "package" ? selectedPackage : venue)
                    .id,
                  select: (item) => {
                    const change =
                      pickKind === "package" ? setSelectedPackage : setVenue;
                    change({ id: item.id, name: item.name });
                    remember([item]);
                  },
                }
          }
        />
      )}
      {discard && (
        <Dialog
          className="booking-flow-dialog"
          title="Discard changes?"
          intro="Your unsaved day changes will be lost."
          onClose={() => setDiscard(undefined)}
          actions={
            <>
              <Button variant="secondary" onClick={() => setDiscard(undefined)}>
                Keep editing
              </Button>
              <Button
                variant="danger"
                onClick={() => {
                  setDirty(false);
                  setDiscard(undefined);
                  discard.proceed();
                }}
              >
                Discard changes
              </Button>
            </>
          }
        />
      )}
    </>
  );
}
