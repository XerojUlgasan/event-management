import { useState } from "react";
import { Button, Dialog, MonthCalendar, Tabs } from "@event-management/ui";
import {
  dateError,
  earliestSelectableEventDate,
  maxInquiryDates,
} from "../../lib/utils/booking-requests/booking-dates";
import {
  inquiryDateErrors,
  type InquiryDay,
  type InquiryValidationErrors,
} from "../../lib/services/salikha/storefront-intent";
import { bookingDateLabel } from "../../lib/utils/booking-requests/booking-dates";

export function BookingWorkflowDates({
  days,
  multi,
  errors,
  onMode,
  onDate,
  onRemove,
  onDone,
}: {
  days: InquiryDay[];
  multi: boolean;
  errors: InquiryValidationErrors;
  onMode: (multi: boolean, keep?: InquiryDay) => void;
  onDate: (date: string, replace?: InquiryDay) => void;
  onRemove: (id: string) => void;
  onDone: () => void;
}) {
  const earliest = earliestSelectableEventDate();

  const [month, setMonth] = useState(() => {
    const day = days.find(({ date }) => !dateError(date, 0, [date], earliest));

    return (day?.date ?? earliest).slice(0, 7);
  });

  const [move, setMove] = useState<InquiryDay>();
  const [keepOne, setKeepOne] = useState(false);
  const [remove, setRemove] = useState<InquiryDay>();
  const [selectionError, setSelectionError] = useState("");

  const selected = days.filter(({ date }) => date);

  const dateIssues = inquiryDateErrors(days, multi);

  return (
    <section className="booking-flow-dates">
      <Tabs
        variant="segmented"
        aria-label="Event duration"
        items={[
          { value: "one", label: "One-day event" },
          { value: "multi", label: "Multi-day event" },
        ]}
        active={multi ? "multi" : "one"}
        onChange={(mode) => {
          setSelectionError("");

          if (mode === "one" && selected.length > 1) setKeepOne(true);
          else onMode(mode === "multi");
        }}
      />
      {errors.days && (
        <p className="ui-field-error" tabIndex={-1} data-date-error>
          {errors.days}
        </p>
      )}
      <MonthCalendar
        month={month}
        onMonthChange={setMonth}
        selectedDates={selected.map(({ date }) => date)}
        minDate={earliest}
        showCounts={false}
        caption={
          move
            ? `Choose a new date for ${bookingDateLabel(move.date)}.`
            : multi
              ? "Choose at least two dates."
              : "Choose an event date."
        }
        onDateSelect={(date) => {
          const existing = selected.find((day) => day.date === date);

          setSelectionError("");

          if (existing) {
            if (move && existing.id !== move.id)
              setSelectionError(
                "That date is already selected. Choose a different date.",
              );
            else if (move) setMove(undefined);
            else if (multi) setRemove(existing);

            return;
          }

          if (selected.length < maxInquiryDates || move || !multi)
            onDate(date, move);

          setMove(undefined);
        }}
      />
      {selectionError && (
        <p className="ui-field-error" role="alert">
          {selectionError}
        </p>
      )}
      {selected.length > 0 && (
        <ul className="booking-flow-date-edits" aria-label="Selected dates">
          {selected.map((day) => (
            <li key={day.id}>
              <div>
                <strong>{bookingDateLabel(day.date)}</strong>
                {dateIssues[`date-${day.id}`] && (
                  <small
                    className="ui-field-error"
                    tabIndex={-1}
                    data-date-error
                  >
                    {dateIssues[`date-${day.id}`]}
                  </small>
                )}
              </div>
              <div>
                <Button
                  variant="link"
                  aria-pressed={move?.id === day.id}
                  onClick={() => {
                    setMove(day);
                    setSelectionError("");
                    setMonth(
                      (dateError(day.date, 0, [day.date], earliest)
                        ? earliest
                        : day.date
                      ).slice(0, 7),
                    );
                  }}
                >
                  Change
                  <span className="sr-only"> {bookingDateLabel(day.date)}</span>
                </Button>
                {multi && (
                  <Button variant="link" onClick={() => setRemove(day)}>
                    Remove
                    <span className="sr-only">
                      {" "}
                      {bookingDateLabel(day.date)}
                    </span>
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {selected.length >= maxInquiryDates && (
        <p role="status">You can select up to {maxInquiryDates} dates.</p>
      )}
      {!Object.keys(dateIssues).length && (
        <Button variant="secondary" onClick={onDone}>
          Done editing dates
        </Button>
      )}
      {keepOne && (
        <Dialog
          title="Which date should we keep?"
          intro="The other dates and their selections will be removed."
          onClose={() => setKeepOne(false)}
          actions={
            <Button variant="secondary" onClick={() => setKeepOne(false)}>
              Cancel
            </Button>
          }
        >
          <div className="booking-flow-keep-dates">
            {selected.map((day) => (
              <Button
                key={day.id}
                variant="secondary"
                onClick={() => {
                  setKeepOne(false);
                  onMode(false, day);
                }}
              >
                Keep {bookingDateLabel(day.date, true)}
              </Button>
            ))}
          </div>
        </Dialog>
      )}
      {remove && (
        <Dialog
          title={`Remove ${bookingDateLabel(remove.date)}?`}
          intro="This removes the selections and details for this date."
          onClose={() => setRemove(undefined)}
          actions={
            <>
              <Button variant="secondary" onClick={() => setRemove(undefined)}>
                Cancel
              </Button>
              <Button
                variant="danger"
                onClick={() => {
                  onRemove(remove.id);

                  if (move?.id === remove.id) setMove(undefined);

                  setRemove(undefined);
                }}
              >
                Remove day
              </Button>
            </>
          }
        />
      )}
    </section>
  );
}
