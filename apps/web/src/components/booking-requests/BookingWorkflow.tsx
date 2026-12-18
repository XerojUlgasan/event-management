import {
  BookingWorkflowDayFields,
  BookingWorkflowDayNavigation,
  BookingWorkflowDaySelections,
} from "./BookingWorkflowDay";
import "../../styles/booking-requests/storefront-inquiry.css";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button, Dialog, Icon, Toast } from "@event-management/ui";
import { MAX_BOOKING_ADDON_SERVICES } from "@event-management/contracts/limits/booking-requests";
import { catalogCollections } from "@event-management/contracts/organizer-catalog";
import type { StorefrontListing } from "../../lib/data/salikha/storefront";
import {
  bookingSteps,
  bulkDayUpdate,
  datedDay,
  emptySelections,
  replaceStartingSelection,
  setCategory,
} from "../../lib/services/booking-requests/booking-workflow";
import {
  inquiryChoices,
  inquiryCollections,
  inquiryDateErrors,
  inquiryFieldErrors,
  newInquiryDay,
  type BookingProgress,
  type BookingStep,
  type InquiryCollection,
  type InquiryDay,
  type InquiryFields,
  type InquirySelection,
  type InquirySelections,
} from "../../lib/services/salikha/storefront-intent";
import { BookingWorkflowDates } from "./BookingWorkflowDates";
import { bookingDateLabel } from "../../lib/utils/booking-requests/booking-dates";
import { BookingWorkflowReview } from "./BookingWorkflowReview";
import { StorefrontInquiryFields } from "./StorefrontInquiryFields";
import {
  InquiryCategoryCards,
  StorefrontInquirySelections,
} from "./StorefrontInquirySelections";

const labels = {
  choose: "Choose",
  details: "Details",
  extras: "Extras",
  review: "Review",
};

const stepTitles = {
  choose: "What would you like to book?",
  details: "Event details",
  extras: "Optional extras",
  review: "Review your request",
};

type Props = {
  days: InquiryDay[];
  fields: InquiryFields;
  progress: BookingProgress;
  items: readonly StorefrontListing[];
  organizer: string;
  catalogStatus?: ReactNode;
  manual?: boolean;
  locked?: boolean;
  busy?: boolean;
  submitError?: string;
  submitAction: ReactNode;
  onClose: () => void;
  onFields: (fields: InquiryFields) => void;
  onChange: (days: InquiryDay[], progress: BookingProgress) => void;
  resolveSelection?: (item: StorefrontListing) => Promise<InquirySelection>;
};

type Confirmation = {
  title: string;
  detail: ReactNode;
  action: string;
  run: () => void;
};

export function BookingWorkflow({
  days,
  fields,
  progress,
  items,
  organizer,
  catalogStatus,
  manual,
  locked = false,
  busy = false,
  submitError,
  submitAction,
  onClose,
  onFields,
  onChange,
  resolveSelection,
}: Props) {
  const { step, primary, multi } = progress;
  const [picker, setPicker] = useState<InquiryCollection>();
  const [starting, setStarting] = useState<InquirySelections>(emptySelections);
  const [activeId, setActiveId] = useState<string | undefined>(
    progress.activeDayId ?? days[0]?.id,
  );

  const initialDateSelection = useRef(!days.some(({ date }) => date));

  const [dateEditor, setDateEditor] = useState(
    () => Object.keys(inquiryDateErrors(days, multi)).length > 0,
  );

  const [returnToReview, setReturnToReview] = useState(false);
  const [contactOpen, setContactOpen] = useState(false);
  const [checkedFields, setCheckedFields] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState<Confirmation>();
  const [undo, setUndo] = useState<{
    previous?: InquiryDay[];
    message: string;
  }>();
  const [resolving, setResolving] = useState(false);
  const picking = useRef(false);
  const packageDetails = useRef(
    new Map<string, Promise<ReadonlySet<string>>>(),
  );
  const heading = useRef<HTMLHeadingElement>(null);
  const body = useRef<HTMLDivElement>(null);

  const activeIndex = Math.max(
    0,
    days.findIndex(({ id }) => id === activeId),
  );

  const day = days[activeIndex];
  const review = step === "review" && !locked;
  const currentIssues =
    review || checkedFields.length
      ? inquiryFieldErrors(fields, days, { multi })
      : {};
  const reviewHasErrors = review && Object.keys(currentIssues).length > 0;

  const errors = Object.fromEntries(
    Object.entries(currentIssues).filter(
      ([key]) => review || checkedFields.includes(key),
    ),
  );

  const current = bookingSteps.indexOf(step);
  const selectingDates = step === "details" && dateEditor && !picker;
  const showDay =
    !locked && step !== "choose" && step !== "review" && day?.date;
  const title = picker
    ? `Choose ${catalogCollections[picker].toLowerCase()}`
    : selectingDates
      ? "When is your event?"
      : stepTitles[step];

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    body.current?.scrollTo({ top: 0 });
  }, [step, picker, selectingDates]);

  useEffect(() => {
    if (progress.activeDayId) setActiveId(progress.activeDayId);
  }, [progress.activeDayId]);

  function change(nextDays: InquiryDay[], nextProgress = progress) {
    setUndo(undefined);
    onChange(nextDays, nextProgress);
  }

  function go(step: BookingStep, id = days[0]?.id) {
    setPicker(undefined);
    setError("");
    setActiveId(id);
    change(days, { ...progress, step, activeDayId: id });
  }

  function commitDay(selections: InquirySelections) {
    change(
      days.map((value) =>
        value.id === day.id ? { ...value, selections } : value,
      ),
    );
  }

  function startingChoice(
    category: InquiryCollection | null,
    selected: InquirySelection[],
  ) {
    const next = replaceStartingSelection(days, progress, category, selected);

    const apply = () => {
      setPicker(undefined);
      setError("");
      setCheckedFields([]);
      setActiveId(next.days[0]?.id);
      setDateEditor(
        Object.keys(inquiryDateErrors(next.days, multi)).length > 0,
      );
      change(next.days, {
        ...next.progress,
        step: "details",
        activeDayId: next.days[0]?.id,
      });
    };

    if (next.exceedsServiceLimit) {
      setError(
        `These starting services would exceed the limit of ${MAX_BOOKING_ADDON_SERVICES} services on a day.`,
      );

      return;
    }

    if (
      next.conflicts.length ||
      (primary &&
        days.some(({ date }) => date) &&
        (primary !== category || !sameStarting(category, selected)))
    ) {
      setConfirm({
        title: "Change your starting selection?",
        detail: (
          <p>
            This updates dates using the original choice.{" "}
            {next.conflicts.length > 0 &&
              `The existing ${category === "packages" ? "package" : "venue"} will be replaced on ${dateList(next.conflicts)}.`}
          </p>
        ),
        action: "Change selection",
        run: apply,
      });
    } else apply();
  }

  function sameStarting(
    category: InquiryCollection | null,
    items: InquirySelection[],
  ) {
    const before = category
      ? inquiryChoices(progress.startingSelections, category)
      : [];

    return (
      before.length === items.length &&
      items.every(({ id }) => before.some((item) => item.id === id))
    );
  }

  async function select(item: StorefrontListing) {
    if (!picker || picking.current) return;

    const chosen = step === "choose" ? starting : day.selections;
    const existing = inquiryChoices(chosen, picker);

    const selected = existing.some(({ id }) => id === item.id);

    if (picker === "services" && selected) {
      const next = setCategory(
        chosen,
        picker,
        existing.filter(({ id }) => id !== item.id),
      );

      if (step === "choose") setStarting(next);
      else commitDay(next);

      return;
    }

    if (picker !== "services" && selected) {
      // Re-selecting a stale manual item refreshes its catalog snapshot.
      if (!resolveSelection) {
        if (step === "choose") startingChoice(picker, existing);
        else setPicker(undefined);

        return;
      }
    }

    if (picker === "services" && existing.length >= MAX_BOOKING_ADDON_SERVICES)
      return;

    setError("");
    picking.current = true;

    if (resolveSelection) setResolving(true);

    try {
      const entry = resolveSelection
        ? await resolveSelection(item)
        : { id: item.id, name: item.name };

      if (resolveSelection && item.collection === "packages")
        packageDetails.current.delete(item.id);

      if (picker === "services") {
        const next = setCategory(chosen, picker, [...existing, entry]);

        if (step === "choose") setStarting(next);
        else commitDay(next);
      } else if (step === "choose") startingChoice(picker, [entry]);
      else {
        const apply = () => {
          commitDay(setCategory(chosen, picker, [entry]));
          setPicker(undefined);
        };

        if (existing.length && !selected)
          setConfirm({
            title: `Replace ${existing[0].name}?`,
            detail: (
              <p>
                {item.name} will be selected for{" "}
                {bookingDateLabel(day.date, true)}.
              </p>
            ),
            action: "Replace selection",
            run: apply,
          });
        else apply();
      }
    } catch {
      setError(
        "This listing could not be loaded. Try again or choose another listing.",
      );
    } finally {
      picking.current = false;
      setResolving(false);
    }
  }

  function updateDate(date: string, replace?: InquiryDay) {
    const placeholder = days.find((value) => !value.date);

    const retained = replace ?? (multi ? placeholder : day);

    const next = retained
      ? days.map((value) =>
          value.id === retained.id ? { ...value, date } : value,
        )
      : [...days, datedDay(date, progress)];

    next.sort((a, b) => a.date.localeCompare(b.date));

    const chosen =
      retained?.id ?? next.find((value) => value.date === date)?.id;

    const complete = !Object.keys(inquiryDateErrors(next, multi)).length;
    const nextActive =
      complete && initialDateSelection.current ? next[0]?.id : chosen;
    setActiveId(nextActive);

    if (complete) {
      setDateEditor(false);
      initialDateSelection.current = false;
    }

    change(next, { ...progress, activeDayId: nextActive });
  }

  function showValidation(issues: string[]) {
    const dateIssue = issues.find(
      (key) => key === "days" || key.startsWith("date-"),
    );

    const firstIssue = dateIssue ?? issues[0];

    const badDay = days.find(({ id }) => firstIssue.endsWith(`-${id}`));

    const invalidStep = validationStep(firstIssue, primary);
    const target = badDay?.id ?? activeId ?? days[0]?.id;

    setCheckedFields(issues);
    setError("");
    setActiveId(target);
    setDateEditor(Boolean(dateIssue));

    if (!badDay && !dateIssue) setContactOpen(true);

    if (step !== invalidStep || activeId !== target)
      change(days, { ...progress, step: invalidStep, activeDayId: target });

    window.requestAnimationFrame(() => {
      const control = body.current?.querySelector<HTMLElement>(
        '[aria-invalid="true"], [data-date-error]',
      );

      for (
        let disclosure = control?.closest("details");
        disclosure;
        disclosure = disclosure.parentElement?.closest("details")
      ) {
        disclosure.open = true;
      }

      control?.focus();
    });
  }

  function checkAndAdvance(next: BookingStep) {
    const issues = Object.keys(
      inquiryFieldErrors(fields, days, { multi }),
    ).filter(
      (key) => next !== "extras" || validationStep(key, primary) === "details",
    );

    if (issues.length) {
      showValidation(issues);

      return;
    }

    setCheckedFields([]);
    setReturnToReview(false);
    go(next);
  }

  function advanceDay(nextId: string) {
    const issues = Object.keys(
      inquiryFieldErrors(fields, days, { multi }),
    ).filter(
      (key) =>
        key.endsWith(`-${day.id}`) && validationStep(key, primary) === step,
    );

    if (issues.length) showValidation(issues);
    else focusDay(nextId);
  }

  function editReview(
    target: "details" | "extras" | "dates" | "contact",
    id?: string,
  ) {
    setReturnToReview(true);
    setDateEditor(target === "dates");
    setContactOpen(target === "contact");
    go(target === "extras" ? "extras" : "details", id);
  }

  function applyAll() {
    const section = step === "extras" ? "extras" : "details";
    const next = bulkDayUpdate(days, day, progress, section);
    const copiedFields =
      section === "extras"
        ? "extras"
        : "starting selections, guest count, and start time";

    if (next.exceedsServiceLimit) {
      setError(
        `Applying these extras would exceed the limit of ${MAX_BOOKING_ADDON_SERVICES} services on a day.`,
      );

      return;
    }

    const copied = (key: string) =>
      (section === "details" && /^(guestCount|startTime)-/.test(key)) ||
      (selectionCategory(key) !== undefined &&
        validationStep(key, primary) === section);

    const sourceIssues = Object.keys(
      inquiryFieldErrors(fields, days, { multi }),
    ).filter((key) => key.endsWith(`-${day.id}`) && copied(key));

    if (sourceIssues.length) {
      showValidation(sourceIssues);

      return;
    }

    const resultIssues = inquiryFieldErrors(fields, next.days, { multi });

    const invalidTarget = next.changed.find(({ id }) =>
      Object.keys(resultIssues).some(
        (key) => key.endsWith(`-${id}`) && copied(key),
      ),
    );

    if (invalidTarget) {
      const problem = Object.entries(resultIssues).find(
        ([key]) => key.endsWith(`-${invalidTarget.id}`) && copied(key),
      );

      setError(
        `Check the copied details for ${bookingDateLabel(invalidTarget.date)}. ${problem?.[1] ?? ""}`,
      );

      return;
    }

    if (!next.changed.length) {
      setError("");
      setUndo({ message: "These dates already match." });

      return;
    }

    const apply = () => {
      setError("");
      onChange(next.days, progress);
      setUndo({
        previous: days,
        message: `Applied ${copiedFields} to ${dateList(next.changed)}.`,
      });
    };

    if (next.conflicts.length)
      setConfirm({
        title: "Apply to all days?",
        detail: (
          <>
            <p>
              Copy {copiedFields} from {bookingDateLabel(day.date)} to{" "}
              {dateList(next.changed)}.
            </p>
            <p>
              This replaces customized values on {dateList(next.conflicts)}.
            </p>
          </>
        ),
        action: "Apply to all days",
        run: apply,
      });
    else apply();
  }

  function openPicker(category: InquiryCollection) {
    setStarting(progress.startingSelections);
    setError("");
    setPicker(category);
  }

  function focusDay(id: string) {
    setActiveId(id);
    setError("");
    onChange(days, { ...progress, activeDayId: id });
  }

  function updateDay(changes: Partial<InquiryDay>) {
    change(
      days.map((value) =>
        value.id === day.id ? { ...value, ...changes } : value,
      ),
    );
  }

  const nextDate = days[activeIndex + 1];
  const nextStep = step === "details" && !returnToReview ? "extras" : "review";

  const advance = () => checkAndAdvance(nextStep);

  const actions = picker ? (
    <>
      <Button
        variant="secondary"
        disabled={resolving}
        onClick={() => setPicker(undefined)}
      >
        Back
      </Button>
      {picker === "services" && (
        <>
          {step !== "choose" && (
            <span role="status">{day.selections.services.length} selected</span>
          )}
          <Button
            disabled={
              resolving || (step === "choose" && !starting.services.length)
            }
            onClick={() =>
              step === "choose"
                ? startingChoice("services", starting.services)
                : setPicker(undefined)
            }
          >
            {step === "choose"
              ? `Continue with ${starting.services.length} selected`
              : "Done"}
          </Button>
        </>
      )}
    </>
  ) : step === "review" ? (
    <>
      {!locked && (
        <Button
          variant="secondary"
          disabled={busy}
          onClick={() => go("extras")}
        >
          Back
        </Button>
      )}
      {reviewHasErrors ? (
        <Button onClick={() => checkAndAdvance("review")}>Fix details</Button>
      ) : (
        submitAction
      )}
    </>
  ) : step === "choose" ? (
    (primary || days.some(({ date }) => date)) && (
      <Button variant="secondary" onClick={() => go("details")}>
        Keep current selections
      </Button>
    )
  ) : selectingDates ? (
    <Button
      variant="secondary"
      onClick={() =>
        returnToReview ? checkAndAdvance("review") : go("choose")
      }
    >
      Back
    </Button>
  ) : (
    <>
      <Button
        variant="secondary"
        onClick={() => {
          if (returnToReview) advance();
          else if (activeIndex > 0) focusDay(days[activeIndex - 1].id);
          else if (step === "extras") go("details");
          else go("choose");
        }}
      >
        Back
      </Button>
      {nextDate && !returnToReview && (
        <Button variant="link" onClick={advance}>
          {step === "details" ? "Go to extras" : "Go to review"}
        </Button>
      )}
      <Button
        onClick={() =>
          nextDate && !returnToReview ? advanceDay(nextDate.id) : advance()
        }
      >
        {returnToReview
          ? "Save changes"
          : nextDate
            ? "Next day"
            : step === "details"
              ? "Continue to extras"
              : "Review booking"}
      </Button>
    </>
  );

  return (
    <Dialog
      className="salikha-inquiry booking-flow"
      title={
        <span ref={heading} tabIndex={-1}>
          {title}
        </span>
      }
      intro={
        <>
          To <strong>{organizer}</strong>
        </>
      }
      onClose={() => {
        if (!busy && !resolving) onClose();
      }}
      actions={
        actions ? (
          <div className="salikha-inquiry-actions">{actions}</div>
        ) : undefined
      }
    >
      <div ref={body} className="salikha-inquiry-body">
        <nav aria-label="Booking progress">
          <ol className="salikha-inquiry-progress">
            {bookingSteps.map((value, index) => (
              <li key={value}>
                <Button
                  variant="plain"
                  aria-current={index === current ? "step" : undefined}
                  data-complete={index < current || undefined}
                  disabled={index >= current || locked || busy || resolving}
                  onClick={() => {
                    setReturnToReview(false);
                    go(value);
                  }}
                >
                  <span aria-hidden="true">
                    {index < current ? (
                      <Icon name="check" size={14} />
                    ) : (
                      index + 1
                    )}
                  </span>
                  {labels[value]}
                </Button>
              </li>
            ))}
          </ol>
        </nav>
        {showDay &&
          (!selectingDates || days.filter(({ date }) => date).length > 1) && (
            <BookingWorkflowDayNavigation
              days={days}
              activeIndex={activeIndex}
              disabled={resolving}
              onDay={focusDay}
              onDates={
                step === "details" && !picker && !selectingDates
                  ? () => setDateEditor(true)
                  : undefined
              }
            />
          )}
        {(error ||
          submitError ||
          (step !== "choose" && Object.keys(errors).length > 0)) && (
          <Toast tone="danger" placement="inline">
            {error ||
              submitError ||
              (reviewHasErrors
                ? "Some details need attention before you can submit."
                : errors.timeZone ||
                  "Check the highlighted fields before continuing.")}
          </Toast>
        )}
        {picker ? (
          <>
            {catalogStatus}
            <StorefrontInquirySelections
              key={picker}
              items={items}
              collection={picker}
              selections={step === "choose" ? starting : day.selections}
              onSelect={(item) => void select(item)}
              pending={resolving}
            />
          </>
        ) : step === "choose" ? (
          <>
            <InquiryCategoryCards
              collections={inquiryCollections}
              onChoose={openPicker}
            />
            <Button
              variant="link"
              className="booking-flow-custom"
              onClick={() => startingChoice(null, [])}
            >
              Plan a custom event
            </Button>
          </>
        ) : selectingDates ? (
          <BookingWorkflowDates
            days={days}
            multi={multi}
            errors={errors}
            onDate={updateDate}
            onDone={() => setDateEditor(false)}
            onRemove={(id) => {
              const remain = days.filter((value) => value.id !== id);

              change(
                remain.length
                  ? remain
                  : [
                      {
                        ...newInquiryDay(),
                        selections: progress.startingSelections,
                      },
                    ],
              );

              if (id === activeId) setActiveId(remain[0]?.id);
            }}
            onMode={(mode, keep) => {
              if (keep) {
                change([keep], { ...progress, multi: mode });
                setActiveId(keep.id);
                setDateEditor(
                  Object.keys(inquiryDateErrors([keep], mode)).length > 0,
                );
              } else change(days, { ...progress, multi: mode });
            }}
          />
        ) : step === "review" ? (
          <>
            {locked && (
              <p className="salikha-note" role="status">
                Send again to check whether your earlier attempt went through.
              </p>
            )}
            <BookingWorkflowReview
              days={days}
              fields={fields}
              items={items}
              packageDetails={packageDetails.current}
              locked={locked}
              onEdit={editReview}
            />
          </>
        ) : (
          <>
            <BookingWorkflowDaySelections
              day={day}
              collections={
                step === "details"
                  ? primary
                    ? [primary]
                    : []
                  : inquiryCollections.filter(
                      (category) => category !== primary,
                    )
              }
              items={items}
              errors={errors}
              onPicker={openPicker}
              onSelections={commitDay}
            />
            {step === "details" && (
              <BookingWorkflowDayFields
                day={day}
                errors={errors}
                timeZone={fields.timeZone}
                onChange={updateDay}
              />
            )}
            {days.length > 1 && (
              <Button
                variant="secondary"
                className="booking-flow-apply"
                onClick={applyAll}
              >
                {step === "details"
                  ? "Apply these details to all days"
                  : "Apply these extras to all days"}
              </Button>
            )}
            {undo && (
              <div className="booking-flow-line">
                <span role="status">{undo.message}</span>
                {undo.previous && (
                  <Button
                    variant="link"
                    onClick={() => {
                      if (undo.previous) change(undo.previous);
                    }}
                  >
                    Undo
                  </Button>
                )}
              </div>
            )}
            {step === "details" && (
              <details
                className="salikha-inquiry-more"
                open={contactOpen || activeIndex === 0}
                onToggle={(event) => {
                  if (activeIndex !== 0)
                    setContactOpen(event.currentTarget.open);
                }}
              >
                <summary>Booking and contact information</summary>
                <div className="salikha-inquiry-form">
                  <StorefrontInquiryFields
                    fields={fields}
                    errors={errors}
                    onChange={onFields}
                    manual={manual}
                  />
                </div>
              </details>
            )}
          </>
        )}
      </div>
      {confirm && (
        <Dialog
          title={confirm.title}
          onClose={() => setConfirm(undefined)}
          actions={
            <>
              <Button variant="secondary" onClick={() => setConfirm(undefined)}>
                Cancel
              </Button>
              <Button
                onClick={() => {
                  setConfirm(undefined);
                  confirm.run();
                }}
              >
                {confirm.action}
              </Button>
            </>
          }
        >
          {confirm.detail}
        </Dialog>
      )}
    </Dialog>
  );
}

function dateList(days: InquiryDay[]) {
  return days.map(({ date }) => bookingDateLabel(date)).join(", ");
}

function selectionCategory(key: string): InquiryCollection | undefined {
  if (key.startsWith("package-")) return "packages";

  if (key.startsWith("venue-")) return "venues";

  if (/^(service|services|serviceNotes|requestedHours)-/.test(key))
    return "services";
}

function validationStep(key: string, primary: InquiryCollection | null) {
  const category = selectionCategory(key);

  return category && category !== primary ? "extras" : "details";
}
