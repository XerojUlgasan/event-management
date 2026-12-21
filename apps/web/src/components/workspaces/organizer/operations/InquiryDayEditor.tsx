import { calendarDateInTimeZone } from "@event-management/contracts/calendar-date";
import {
  eventDaySelectionRequired,
  hasEventDaySelection,
} from "@event-management/contracts/booking-draft";
import {
  useEffect,
  useId,
  useState,
  type ReactNode,
  type SubmitEvent,
} from "react";
import { Button, FormField, Input, Textarea } from "@event-management/ui";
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
import type { InquiryCatalogItem } from "@event-management/contracts/inquiry-desk";
import type { CatalogPackage } from "@event-management/contracts/catalog";
import { getBookingPackage } from "../../../../lib/data/booking-requests/packages";
import {
  localInput,
  zonedInstant,
} from "../../../../lib/utils/event-days/event-day-time";
import { InquiryDatePicker } from "../../../booking-requests/InquiryDatePicker";
import { InquiryDayTimeField } from "./InquiryDayTimeField";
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
  const selectionHint = useId();

  const [today] = useState(() => calendarDateInTimeZone(new Date(), zone));

  const [date, setDate] = useState(move ? "" : (day?.date ?? ""));
  const [start, setStart] = useState(
    localInput(day?.startsAt ?? null, zone).slice(11),
  );
  const [end, setEnd] = useState(
    localInput(day?.endsAt ?? null, zone).slice(11),
  );
  const [endDate, setEndDate] = useState(
    !move && day?.endDate !== day?.date ? (day?.endDate ?? "") : "",
  );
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
  const [pickKind, setPickKind] = useState<"venue" | "service" | "package">();
  const [error, setError] = useState("");
  const hasSelection = hasEventDaySelection({
    venueId: venue.id,
    packageId: selectedPackage.id,
    services,
  });
  const [verified, setVerified] = useState<
    Partial<Record<InquiryDayCheckGroup, boolean>>
  >({});
  const checks = applicableInquiryDayChecks({ venueId: venue.id, services });
  let replacementTimesReady = false;

  if (move && date && start && end) {
    try {
      replacementTimesReady =
        Date.parse(readTime(endDate || date, end, zone, null) ?? "") >
        Date.parse(readTime(date, start, zone, null) ?? "");
    } catch {
      // Unknown or skipped civil times cannot be verified.
    }
  }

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

  function pickItem(item: InquiryCatalogItem) {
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

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();

    if (pending) return;

    setError("");

    if (!hasSelection) {
      setError(eventDaySelectionRequired);

      return;
    }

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

  return (
    <>
      <form className="planning-day-editor" onSubmit={submit}>
        <fieldset disabled={pending} className="planning-editor-section">
          <legend>Schedule</legend>
          <p className="inquiry-secondary">All times use {zone}.</p>
          <div className="planning-editor-schedule">
            <InquiryDatePicker
              date={date}
              today={today}
              label={move ? "Replacement calendar" : "Event calendar"}
              onChange={(value) => {
                setDate(value);
                setVerified({});
              }}
            />
            <div className="planning-editor-fields">
              <FormField label={move ? "Replacement date" : "Event date"}>
                {(props) => (
                  <Input
                    {...props}
                    type="date"
                    name="date"
                    required
                    value={date}
                    onChange={(event) => {
                      setDate(event.currentTarget.value);
                      setVerified({});
                    }}
                  />
                )}
              </FormField>
              <InquiryDayTimeField
                field="start"
                value={start}
                readOnly={false}
                required={move}
                onChange={(value) => {
                  setStart(value);
                  setVerified({});
                }}
              />
              <InquiryDayTimeField
                field="end"
                value={end}
                readOnly={false}
                required={move}
                onChange={(value) => {
                  setEnd(value);
                  setVerified({});
                }}
              />
              <FormField
                label="End date"
                description="Leave blank if the event ends on the same day."
              >
                {(props) => (
                  <Input
                    {...props}
                    name="endDate"
                    type="date"
                    min={date || undefined}
                    value={endDate}
                    onChange={(event) => {
                      setEndDate(event.currentTarget.value);
                      setVerified({});
                    }}
                  />
                )}
              </FormField>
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
          </div>
        </fieldset>
        <section
          className="planning-editor-fields"
          aria-label="Day selections"
          aria-describedby={selectionHint}
        >
          <p id={selectionHint}>{eventDaySelectionRequired}</p>
          <fieldset disabled={pending} className="planning-editor-section">
            <legend>Package · Optional</legend>
            <div className="planning-editor-selection">
              <p>{selectedPackage.name || "No package selected"}</p>
              <div className="inquiry-workflow-actions">
                <Button
                  variant="secondary"
                  size="small"
                  onClick={() => setPickKind("package")}
                >
                  {selectedPackage.id ? "Change package" : "Add package"}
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
              </div>
            </div>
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
          </fieldset>
          <fieldset
            disabled={pending}
            className="planning-editor-section"
            onInput={() => move && setVerified({})}
          >
            <legend>Venue · Optional</legend>
            <div className="planning-editor-selection">
              <p>{venue.name || "No venue selected"}</p>
              <div className="inquiry-workflow-actions">
                <Button
                  variant="secondary"
                  size="small"
                  onClick={() => setPickKind("venue")}
                >
                  {venue.id ? "Change venue" : "Add venue"}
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
              </div>
            </div>
          </fieldset>
          <fieldset disabled={pending} className="planning-editor-section">
            <legend>Services · Optional</legend>
            {!services.length && (
              <p className="inquiry-secondary">
                No services assigned to this day.
              </p>
            )}
            {services.map((service) => (
              <div key={service.serviceId} className="planning-service-editor">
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
              </div>
            ))}
            <Button
              variant="secondary"
              size="small"
              disabled={services.length >= MAX_BOOKING_ADDON_SERVICES}
              onClick={() => setPickKind("service")}
            >
              Add service
            </Button>
          </fieldset>
        </section>
        <fieldset
          disabled={pending}
          className="planning-editor-section"
          onInput={() => move && setVerified({})}
        >
          <legend>Notes · Optional</legend>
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
        {error && (error !== eventDaySelectionRequired || !hasSelection) && (
          <p role="alert">{error}</p>
        )}
        {feedback}
        <div className="inquiry-workflow-actions">
          <Button type="submit" pending={pending}>
            {move ? "Confirm move" : day ? "Save changes" : "Add event day"}
          </Button>
          <Button variant="secondary" disabled={pending} onClick={onCancel}>
            Back to planning
          </Button>
        </div>
      </form>
      {pickKind && (
        <InquiryCatalogDialog
          organizerId={organizerId}
          inquiryId={inquiryId}
          pickKind={pickKind}
          onSelect={pickItem}
          onClose={() => setPickKind(undefined)}
        />
      )}
    </>
  );
}
