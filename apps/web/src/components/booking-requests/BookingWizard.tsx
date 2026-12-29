import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  Button,
  Dialog,
  Icon,
  Input,
  WorkspaceDialog,
  type WorkspaceDialogHandle,
  Select,
} from "@event-management/ui";
import {
  zonedFormat,
  zonedPartValues,
} from "@event-management/contracts/calendar-date";
import type { StorefrontListing } from "../../lib/data/salikha/storefront";
import {
  type InquiryDay,
  type InquiryDraft,
} from "../../lib/services/salikha/storefront-intent";
import { formatEnPh, formatClockTime } from "../../lib/utils/formatting/dates";
import { maxInquiryDates } from "../../lib/utils/booking-requests/booking-dates";
import {
  BookingWizardInformation,
  infoError,
} from "./BookingWizardInformation";
import {
  BookingWizardSchedule,
  dayError,
  scheduleLabel,
  type Day,
} from "./BookingWizardSchedule";
import { BookingPreview } from "./BookingPreview";
import { BookingWizardChoices } from "./BookingWizardChoices";
import {
  bookingWizardDay,
  copyInquiryDay,
  hoursLabel,
  inquiryChoicesAreShared,
  moneyLabel,
  shareInquiryDay,
  venueChangeMessage,
} from "./booking-wizard-day";
import "../../styles/booking-requests/booking-wizard.css";

const timeZone = "Asia/Manila";

const steps = ["Details", "Event days", "Schedule", "Selections", "Review"];

const titles = [
  "Tell us about your event",
  "How many event days?",
  "Set your schedule",
  "Your selections",
  "Review your booking request",
];

function localParts(value?: string) {
  const instant = value ? new Date(value) : null;

  if (!instant || !Number.isFinite(instant.getTime()))
    return { date: "", time: "" };

  const { year, month, day, hour, minute } = zonedPartValues(
    zonedFormat(timeZone, "minute"),
    instant,
  );

  return { date: `${year}-${month}-${day}`, time: `${hour}:${minute}` };
}

function scheduleOf(day: InquiryDay): Day {
  const start = localParts(day.startsAt);
  const end = localParts(day.endsAt);

  return {
    endDate: end.date,
    endTime: end.time,
    startDate: day.schedule?.startDate ?? (start.date || day.date),
    startTime: day.schedule?.startTime ?? start.time,
    notes: day.notes,
  };
}

function applySchedule(day: InquiryDay, value: Day): InquiryDay {
  const { startDate, startTime, notes } = value;
  const startsAt =
    startDate && startTime ? `${startDate}T${startTime}:00+08:00` : undefined;

  return {
    ...day,
    date: startDate,
    notes,
    schedule: { startDate, startTime },
    startsAt,
    endsAt: startsAt === day.startsAt ? day.endsAt : undefined,
  };
}

export function BookingWizard({
  draft,
  onChange,
  items,
  organizerName,
  organizerSlug,
  onClose,
  initialReview,
  readOnly,
  pending,
  error,
  reviewAction,
  selectionStatus,
}: {
  draft: InquiryDraft;
  onChange: (draft: InquiryDraft) => void;
  items: readonly StorefrontListing[];
  organizerName: string;
  organizerSlug: string;
  onClose: () => void;
  initialReview?: boolean;
  readOnly?: boolean;
  pending?: boolean;
  error?: string;
  reviewAction: ReactNode;
  selectionStatus?: ReactNode;
}) {
  const [step, setStep] = useState(initialReview || readOnly ? 4 : 0);
  const [count, setCount] = useState(String(draft.days.length));
  const [openDay, setOpenDay] = useState<number | null>(null);
  const [choiceDay, setChoiceDay] = useState(0);
  const [issue, setIssue] = useState("");
  const [editingReview, setEditingReview] = useState(false);
  const [focusVersion, setFocusVersion] = useState(0);
  const [confirmShared, setConfirmShared] = useState(false);
  const reviewDraft = useRef<InquiryDraft | null>(null);
  const workspace = useRef<WorkspaceDialogHandle>(null);
  const [preview, setPreview] = useState<StorefrontListing>();
  const heading = useRef<HTMLHeadingElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const title = useId();
  const days = draft.days;

  const multipleYears =
    new Set(days.map(({ date }) => date.slice(0, 4)).filter(Boolean)).size > 1;

  const dayLabel = (date: string) =>
    date
      ? formatEnPh(new Date(`${date}T00:00:00Z`), {
          timeZone: "UTC",
          month: "short",
          day: "numeric",
          ...(multipleYears ? { year: "numeric" } : {}),
        })
      : "";

  const models = days.map((day) => bookingWizardDay(day, items));

  const schedule = days.map((day, index) =>
    scheduleOf(
      readOnly
        ? day
        : { ...day, endsAt: models[index].normalized.endsAt ?? undefined },
    ),
  );

  const estimateMinor = models.reduce(
    (sum, { estimate }) => sum + (estimate?.totalMinor ?? 0),
    0,
  );

  const shared = inquiryChoicesAreShared(draft);
  const currentIndex = shared ? 0 : choiceDay;
  const currentDay = days[currentIndex];
  const currentModel = models[currentIndex];
  const { fields } = draft;
  const presetEvent = ["Birthday", "Wedding", "Corporate"].includes(
    fields.eventType,
  );
  const info = {
    contactName: fields.contactName,
    eventType:
      presetEvent || !fields.eventType ? fields.eventType : "__other__",
    customEventType: presetEvent ? "" : fields.eventType,
    phoneNumber: fields.phoneNumber,
    budget: fields.budget,
    specialRequests: fields.details,
  };
  // Keep the Other option selected while its editable value is empty or matches a preset.
  const [chooseOther, setChooseOther] = useState(
    info.eventType === "__other__",
  );

  if (chooseOther) {
    info.eventType = "__other__";
    info.customEventType = fields.eventType;
  }

  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0;

    heading.current?.focus({ preventScroll: true });
  }, [step]);

  useLayoutEffect(() => {
    if (!focusVersion) return;

    scroll.current
      ?.querySelector<HTMLElement>('[aria-invalid="true"], [role="alert"]')
      ?.focus();
  }, [focusVersion]);

  function go(target: number, edit = false) {
    setIssue("");
    setPreview(undefined);
    setEditingReview(edit);
    setStep(target);

    if (target === 4) reviewDraft.current = null;
  }
  function fail(message: string) {
    setIssue(message);
    setFocusVersion((version) => version + 1);
  }
  function saveDays(nextDays: InquiryDay[]) {
    onChange({
      ...draft,
      dayChoiceVersion: 2,
      fields: { ...fields, timeZone },
      days: nextDays,
    });
  }
  function updateChoice(choice: InquiryDay) {
    const before = days[currentIndex].selections;
    const after = choice.selections;

    if (
      before.package?.id !== after.package?.id ||
      before.venue?.id !== after.venue?.id ||
      before.services.length !== after.services.length
    )
      setPreview(undefined);

    setIssue("");
    saveDays(
      days.map((day, index) => {
        if (index === currentIndex) return { ...choice, endsAt: undefined };

        return shared ? shareInquiryDay(choice, day, items) : day;
      }),
    );
  }
  function toggleShared(value: boolean) {
    setIssue("");

    if (value) {
      setConfirmShared(true);

      return;
    }

    setPreview(undefined);
    setChoiceDay(0);
    onChange({ ...draft, applyToAll: false });
  }
  function applyShared() {
    setConfirmShared(false);
    setPreview(undefined);
    setChoiceDay(0);
    onChange({
      ...draft,
      applyToAll: true,
      days: days.map((day, index) =>
        index === 0 ? day : shareInquiryDay(days[0], day, items),
      ),
    });
  }
  function selectChoiceDay(index: number) {
    setIssue("");
    setPreview(undefined);
    setChoiceDay(index);

    if (scroll.current) scroll.current.scrollTop = 0;

    requestAnimationFrame(() =>
      scroll.current
        ?.querySelector<HTMLElement>(
          ".wizard-day-switch [aria-pressed=true], .wizard-day-switch select",
        )
        ?.focus({ preventScroll: true }),
    );
  }
  function advance() {
    if (step === 0) {
      const invalid = infoError(info);

      if (invalid) return fail(invalid);

      go(editingReview ? 4 : 1);

      return;
    }

    if (step === 1) {
      const value = Number(count);

      if (!Number.isInteger(value) || value < 1 || value > maxInquiryDates)
        return fail(`Enter a whole number from 1 to ${maxInquiryDates}.`);

      const resized = days.slice(0, value);

      while (resized.length < value)
        resized.push(copyInquiryDay(resized[resized.length - 1], items));

      const ranges = resized.map(scheduleOf);

      const missing = ranges.findIndex((day, index) =>
        dayError(day, ranges, index),
      );

      saveDays(resized);
      setChoiceDay(Math.min(choiceDay, value - 1));
      setOpenDay(missing < 0 ? null : missing);
      go(2, editingReview);

      return;
    }

    if (step === 2) {
      const missing = schedule.findIndex((day, index) =>
        dayError(day, schedule, index),
      );

      if (missing >= 0) {
        setOpenDay(missing);

        return fail(dayError(schedule[missing], schedule, missing));
      }

      setPreview(undefined);
      setChoiceDay(0);

      const allSelected = models.every(({ error }) => !error);

      go(editingReview && allSelected ? 4 : 3);

      return;
    }

    const invalid = currentModel.error;

    if (invalid) return fail(invalid);

    if (!shared && !editingReview && choiceDay < days.length - 1) {
      selectChoiceDay(choiceDay + 1);

      return;
    }

    const missing = models.findIndex(({ error }) => Boolean(error));

    if (missing >= 0) {
      if (shared) onChange({ ...draft, applyToAll: false });

      selectChoiceDay(missing);

      return fail(models[missing].error);
    }

    saveDays(
      days.map((day, index) => {
        const { normalized, serviceEntries } = models[index];

        return {
          ...day,
          guestCount: normalized.guestCount?.toString() ?? "",
          endsAt: normalized.endsAt ?? undefined,
          selections: {
            ...day.selections,
            venue: normalized.venueId ? day.selections.venue : undefined,
            venueHours:
              normalized.venueMinutes === null
                ? undefined
                : day.selections.venueHours,
            services: serviceEntries,
          },
        };
      }),
    );
    go(4);
  }

  function changeStep(target: number, index?: number) {
    if (target === 1) setCount(String(days.length));

    if (target === 2) setOpenDay(index ?? null);

    if (target === 3 && index !== undefined) setChoiceDay(index);

    if (step === 4) reviewDraft.current = draft;

    go(target, step === 4);
  }

  function back() {
    if (editingReview && reviewDraft.current) {
      onChange(reviewDraft.current);
      setCount(String(reviewDraft.current.days.length));
      setChooseOther(
        !["Birthday", "Wedding", "Corporate", ""].includes(
          reviewDraft.current.fields.eventType,
        ),
      );
      setPreview(undefined);
      setChoiceDay(0);
      go(4);

      return;
    }

    if (step === 3 && !shared && choiceDay > 0) selectChoiceDay(choiceDay - 1);
    else changeStep(step - 1);
  }

  const reviewScheduleDay =
    step === 4 && !readOnly
      ? schedule.findIndex((day, index) => dayError(day, schedule, index))
      : -1;

  const reviewChoiceDay =
    step === 4 && !readOnly
      ? models.findIndex(({ error }) => Boolean(error))
      : -1;

  const reviewIssue =
    step === 4 &&
    !readOnly &&
    (infoError(info)
      ? { target: 0, label: "Complete the event details" }
      : reviewScheduleDay >= 0
        ? {
            target: 2,
            index: reviewScheduleDay,
            label: "Complete the schedule",
          }
        : reviewChoiceDay >= 0
          ? {
              target: 3,
              index: reviewChoiceDay,
              label: "Complete the selections",
            }
          : null);

  const nextDay =
    !shared &&
    ((!editingReview && choiceDay < days.length - 1) ||
      models.some(({ error }, index) => index !== choiceDay && error));

  const home =
    currentModel.packageItem ??
    currentModel.venueItem ??
    currentModel.services[0]?.item;
  const shown = preview ?? home;
  function inspect(item: StorefrontListing) {
    setPreview(item);
    workspace.current?.showSidebar();
  }

  return createPortal(
    <WorkspaceDialog
      ref={workspace}
      title="Booking request"
      labelledBy={title}
      icon="clipboard"
      context={organizerName}
      className="booking-wizard"
      mainClassName="wizard-main"
      onClose={onClose}
      closeLabel="Close booking request"
      initialFocus={heading}
      busy={pending}
      sidebarLabel="Preview"
      returnLabel="Request"
      sidebarIcon="eye"
      sidebar={
        <BookingPreview
          item={shown}
          home={home}
          organizerSlug={organizerSlug}
          model={currentModel}
          onBack={() => setPreview(undefined)}
        />
      }
    >
      <nav aria-label="Booking progress">
        <ol className="wizard-progress">
          {steps.map((label, index) => (
            <li key={label} data-done={index < step || undefined}>
              <Button
                variant="plain"
                aria-current={index === step ? "step" : undefined}
                disabled={index >= step || readOnly || pending}
                onClick={() => changeStep(index)}
              >
                <span>
                  {index < step ? <Icon name="check" size={15} /> : index + 1}
                </span>
                <em>{label}</em>
              </Button>
            </li>
          ))}
        </ol>
      </nav>
      <div className="wizard-scroll" ref={scroll}>
        <h2 id={title} ref={heading} tabIndex={-1}>
          {titles[step]}
        </h2>
        {step === 0 && (
          <form
            id="booking-wizard-info"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              advance();
            }}
          >
            {draft.fromEstimate && (
              <div className="wizard-kept-estimate">
                <strong>
                  {days[0].selections.package?.name ??
                    days[0].selections.venue?.name ??
                    days[0].selections.services[0]?.name}
                  {models[0].normalized.guestCount != null &&
                    `, ${models[0].normalized.guestCount} guests`}
                </strong>
                <p>
                  {draft.replacedChoices
                    ? "We replaced your earlier choices with this package estimate. Your details and schedule are still saved."
                    : "We kept the choices from your estimate. You can edit them in Selections."}
                </p>
              </div>
            )}
            <BookingWizardInformation
              data={info}
              validate={Boolean(issue)}
              onChange={(value) => {
                setChooseOther(value.eventType === "__other__");
                onChange({
                  ...draft,
                  fields: {
                    ...fields,
                    eventType:
                      value.eventType === "__other__"
                        ? value.customEventType
                        : value.eventType,
                    contactName: value.contactName,
                    phoneNumber: value.phoneNumber,
                    budget: value.budget,
                    details: value.specialRequests,
                  },
                });
              }}
            />
          </form>
        )}
        {step === 1 && (
          <div className="wizard-count">
            <p>
              Add one event day for each date your event starts. Running past
              midnight still counts as one day.
            </p>
            <div className="wizard-counter">
              <Button
                variant="secondary"
                size="icon"
                icon="minus"
                aria-label="Remove one event day"
                disabled={Number(count) <= 1}
                onClick={() =>
                  setCount(String(Math.max(1, Math.floor(Number(count)) - 1)))
                }
              />
              <Input
                aria-label="Number of event days"
                type="number"
                min={1}
                max={maxInquiryDates}
                inputMode="numeric"
                value={count}
                aria-invalid={Boolean(issue)}
                onChange={(event) => {
                  setIssue("");
                  setCount(event.target.value);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") advance();
                }}
              />
              <Button
                variant="secondary"
                size="icon"
                icon="plus"
                aria-label="Add one event day"
                disabled={Number(count) >= maxInquiryDates}
                onClick={() =>
                  setCount(
                    String(
                      Math.min(maxInquiryDates, Math.floor(Number(count)) + 1),
                    ),
                  )
                }
              />
            </div>
            {issue && (
              <p role="alert" tabIndex={-1}>
                {issue}
              </p>
            )}
            <div className="wizard-examples">
              <p>
                <strong>1 event day</strong> A reception from 6:00 PM to 1:00
                AM.
              </p>
              <p>
                <strong>2 event days</strong> A Friday rehearsal and a separate
                Sunday reception.
              </p>
            </div>
          </div>
        )}
        {step === 2 && (
          <BookingWizardSchedule
            days={schedule}
            active={openDay}
            issue={issue}
            onChange={(values) => {
              setIssue("");
              saveDays(
                days.map((day, index) => applySchedule(day, values[index])),
              );
            }}
            onActive={(index) => {
              setIssue("");
              setOpenDay(index);
            }}
            onFinished={() =>
              requestAnimationFrame(() => next.current?.focus())
            }
          />
        )}
        {step === 3 && (
          <>
            <div className="wizard-facts">
              <span>
                <Icon name="calendar" size={16} />
                {shared && days.length > 1
                  ? days.length + " days"
                  : formatEnPh(new Date(currentDay.date + "T00:00:00Z"), {
                      timeZone: "UTC",
                      weekday: "short",
                      month: "short",
                      day: "numeric",
                      year: "numeric",
                    })}
              </span>
              {schedule[currentIndex].startTime &&
                (!shared || days.length === 1) && (
                  <span>
                    <Icon name="clock" size={16} />
                    {formatClockTime(schedule[currentIndex].startTime)}
                  </span>
                )}
              {currentModel.normalized.guestCount != null && (
                <span>
                  <Icon name="users" size={16} />
                  {currentModel.normalized.guestCount} guests
                </span>
              )}
            </div>
            {days.length > 1 && (
              <label className="wizard-share">
                <Input
                  type="checkbox"
                  variant="plain"
                  checked={shared}
                  onChange={(event) => toggleShared(event.target.checked)}
                />
                <span>
                  Apply to all event days
                  <small>
                    {shared
                      ? "Guests, hours and choices are shared. Untick to edit a day."
                      : "Changes affect only the selected day."}
                  </small>
                </span>
              </label>
            )}
            {!shared && days.length > 1 && (
              <div className="wizard-day-switch">
                {days.length <= 4 ? (
                  days.map((day, index) => (
                    <Button
                      key={day.id}
                      variant="secondary"
                      aria-pressed={index === choiceDay}
                      onClick={() => selectChoiceDay(index)}
                    >
                      Day {index + 1}
                      <small>
                        {dayLabel(day.date)}
                        {day.guestCount && ` · ${day.guestCount} guests`}
                      </small>
                    </Button>
                  ))
                ) : (
                  <Select
                    aria-label="Event day"
                    value={choiceDay}
                    onChange={(event) =>
                      selectChoiceDay(Number(event.target.value))
                    }
                  >
                    {days.map((day, index) => (
                      <option value={index} key={day.id}>
                        Day {index + 1} · {dayLabel(day.date)}
                      </option>
                    ))}
                  </Select>
                )}
              </div>
            )}
            {selectionStatus ?? (
              <BookingWizardChoices
                key={shared ? "shared" : days[choiceDay].id}
                items={items}
                day={currentDay}
                model={currentModel}
                onPreview={inspect}
                activeId={shown?.id}
                onChange={updateChoice}
                issue={issue}
                sharedItems={shared && days.length > 1}
                endTime={
                  !shared || days.length === 1
                    ? schedule[currentIndex].endTime
                    : undefined
                }
              />
            )}
          </>
        )}
        {confirmShared && (
          <Dialog
            title="Apply Day 1 choices to all event days?"
            onClose={() => setConfirmShared(false)}
            actions={
              <>
                <Button
                  variant="secondary"
                  onClick={() => setConfirmShared(false)}
                >
                  Cancel
                </Button>
                <Button onClick={applyShared}>Apply to all days</Button>
              </>
            }
          >
            <p>
              This replaces the guests, hours, package, venue and services on
              the other days. Their dates, start times and day notes stay as
              entered.
            </p>
          </Dialog>
        )}
        {step === 4 && (
          <div className="wizard-review">
            {readOnly && (
              <p role="status">
                Submit again to check whether your previous attempt went
                through.
              </p>
            )}
            <section>
              <div className="wizard-review-heading">
                <h3>{fields.eventType}</h3>
                {!readOnly && !pending && (
                  <Button
                    variant="plain"
                    icon="edit"
                    size="icon"
                    aria-label="Edit event details"
                    onClick={() => changeStep(0)}
                  />
                )}
              </div>
              <p>
                {fields.contactName} · {fields.phoneNumber}
              </p>
              {fields.budget && <p>Budget · {fields.budget}</p>}
              {fields.details && <p>{fields.details}</p>}
            </section>
            <div className="wizard-review-heading">
              <h3>
                {days.length} event {days.length === 1 ? "day" : "days"}
              </h3>
              {!readOnly && !pending && (
                <Button
                  variant="plain"
                  icon="edit"
                  size="icon"
                  aria-label="Edit number of event days"
                  onClick={() => changeStep(1)}
                />
              )}
            </div>
            {days.map((day, index) => {
              const label = scheduleLabel(schedule[index]);
              const model = models[index];
              const { estimate, normalized, pkg } = model;
              const guests = normalized.guestCount ?? day.guestCount;

              return (
                <article key={day.id}>
                  <div className="wizard-review-heading">
                    <h4>Day {index + 1}</h4>
                    {!readOnly && !pending && (
                      <Button
                        variant="plain"
                        icon="calendar"
                        size="icon"
                        aria-label={`Edit schedule for day ${index + 1}`}
                        onClick={() => changeStep(2, index)}
                      />
                    )}
                  </div>
                  <p>
                    <strong>
                      {label === "Schedule incomplete" && day.date
                        ? day.date
                        : label}
                    </strong>
                  </p>
                  {guests ? <p>{guests} guests</p> : null}
                  {day.notes && <p>{day.notes}</p>}
                  <div className="wizard-review-heading">
                    <h4>Selections and extras</h4>
                    {!readOnly && !pending && (
                      <Button
                        variant="plain"
                        icon="edit"
                        size="icon"
                        aria-label={`Edit selections for day ${index + 1}`}
                        onClick={() => changeStep(3, index)}
                      />
                    )}
                  </div>
                  <div className="wizard-price-lines">
                    {estimate?.lines.map((line) => (
                      <div
                        key={line.key}
                        className="wizard-price-line"
                        data-extra={line.part !== "base" || undefined}
                      >
                        <span>
                          {line.name}
                          {line.quantity > 1 &&
                          (line.part !== "base" || line.source === "service")
                            ? ` × ${line.quantity}`
                            : ""}
                          {line.source === "package" &&
                            line.part === "base" &&
                            pkg?.durationMinutes != null && (
                              <small>
                                {hoursLabel(pkg.durationMinutes)} included
                              </small>
                            )}
                          {line.source === "venue" &&
                            line.part === "base" &&
                            normalized.venueMinutes != null && (
                              <small>
                                {hoursLabel(normalized.venueMinutes)} at this
                                venue
                              </small>
                            )}
                        </span>
                        <span>
                          {line.included
                            ? "Included"
                            : moneyLabel(line.amountMinor)}
                        </span>
                      </div>
                    ))}
                    {pkg?.venueId && !normalized.venueId && (
                      <div className="wizard-price-line">
                        <span>{model.keptVenue?.name ?? "Package venue"}</span>
                        <span>Included</span>
                      </div>
                    )}
                    {!estimate?.lines.length && (
                      <ul className="wizard-review-unpriced">
                        {[
                          day.selections.package,
                          day.selections.venue,
                          ...day.selections.services,
                        ].flatMap((entry) =>
                          entry
                            ? [
                                <li key={entry.id}>
                                  {entry.name} · Price on request
                                </li>,
                              ]
                            : [],
                        )}
                      </ul>
                    )}
                    {model.services.map(({ entry }) => {
                      const service = normalized.services.find(
                        ({ serviceId }) => serviceId === entry.id,
                      );

                      const details = [
                        service?.requestedPax != null
                          ? `${service.requestedPax} guests`
                          : null,
                        service?.requestedHours != null
                          ? hoursLabel(service.requestedHours * 60)
                          : null,
                        entry.notes,
                      ].filter(Boolean);

                      return (
                        details.length > 0 && (
                          <p key={entry.id}>
                            {entry.name} · {details.join(" · ")}
                          </p>
                        )
                      );
                    })}
                    <div className="wizard-price-line wizard-day-estimate">
                      <strong>Day {index + 1} estimate</strong>
                      <strong>
                        {moneyLabel(estimate?.totalMinor ?? null)}
                      </strong>
                    </div>
                  </div>
                  {pkg?.venueId && normalized.venueId && (
                    <p>{venueChangeMessage}</p>
                  )}
                </article>
              );
            })}
            <div className="wizard-price-line wizard-grand-estimate">
              <strong>Estimated total</strong>
              <strong>
                {moneyLabel(
                  Number.isSafeInteger(estimateMinor) ? estimateMinor : null,
                )}
              </strong>
            </div>
            <p>
              The organizer will check availability and send a quote with the
              final price. Your request doesn’t reserve a date.
            </p>
          </div>
        )}
      </div>
      <footer className="wizard-footer">
        {error && <p role="alert">{error}</p>}
        <div className="wizard-actions">
          {step > 0 && !readOnly && (
            <Button
              variant="plain"
              className="wizard-back"
              disabled={pending}
              onClick={back}
            >
              <Icon name="arrow" /> {editingReview ? "Cancel edit" : "Back"}
            </Button>
          )}
          {step === 3 && !selectionStatus && (
            <div className="wizard-estimate" role="status">
              <small>
                Estimated total{days.length > 1 ? ` · ${days.length} days` : ""}
              </small>
              <strong>
                {moneyLabel(
                  Number.isSafeInteger(estimateMinor) ? estimateMinor : null,
                )}
              </strong>
            </div>
          )}
          {step === 4 ? (
            reviewIssue ? (
              <Button
                onClick={() =>
                  changeStep(reviewIssue.target, reviewIssue.index)
                }
              >
                {reviewIssue.label}
              </Button>
            ) : (
              reviewAction
            )
          ) : step === 2 && openDay !== null ? (
            <Button
              key="finish"
              type="submit"
              id="finish-day"
              form="schedule-form"
            >
              Done <Icon name="check" />
            </Button>
          ) : (
            <Button
              ref={next}
              type={step === 0 ? "submit" : "button"}
              form={step === 0 ? "booking-wizard-info" : undefined}
              onClick={step === 0 ? undefined : advance}
              disabled={step === 3 && Boolean(selectionStatus)}
            >
              {step === 3
                ? nextDay
                  ? "Next day"
                  : "Review request"
                : "Continue"}{" "}
              <Icon name="arrow" />
            </Button>
          )}
        </div>
      </footer>
    </WorkspaceDialog>,
    document.body,
  );
}
