import "../../styles/booking-requests/storefront-inquiry.css";
import { useId } from "react";
import { Button, FormField, Input } from "@event-management/ui";
import {
  type DateSelection,
  earliestSelectableEventDate,
  maxInquiryDates,
} from "../../lib/utils/booking-requests/booking-dates";

export function SavedDateNote({ note }: { note?: string }) {
  return note ? (
    <p>
      Your earlier draft said “{note}”. To send this preference, copy it into
      your event details or note.
    </p>
  ) : null;
}

export function InquiryDateFields<T extends DateSelection>({
  fields,
  errors,
  onChange,
}: {
  fields: T;
  errors: Partial<Record<string, string>>;
  onChange: (fields: T) => void;
}) {
  const earliest = earliestSelectableEventDate();
  const dateGroupErrorId = useId();
  const dateId = useId();

  return (
    <fieldset
      className="salikha-inquiry-dates"
      aria-describedby={errors.dates ? dateGroupErrorId : undefined}
      aria-invalid={errors.dates ? true : undefined}
      tabIndex={errors.dates ? -1 : undefined}
    >
      <legend>Preferred dates</legend>
      <small>
        Each date is a separate event day. Leave the date blank if you’re
        unsure.
      </small>
      {errors.dates && (
        <small className="ui-field-error" id={dateGroupErrorId}>
          {errors.dates}
        </small>
      )}
      <SavedDateNote note={fields.savedDateNote} />
      {fields.dates.map((date, index) => (
        <div className="salikha-inquiry-date" key={index}>
          <FormField
            label={
              fields.dates.length === 1
                ? "Event date (optional)"
                : `Event date ${index + 1}`
            }
            htmlFor={`${dateId}-${index}`}
            error={errors[`eventDate-${index + 1}`]}
          >
            {(props) => (
              <Input
                {...props}
                name={`eventDate-${index + 1}`}
                type="date"
                required={fields.dates.length > 1}
                min={earliest}
                value={date}
                onClick={(event) => {
                  if (!event.isTrusted) return;

                  try {
                    event.currentTarget.showPicker?.();
                  } catch {
                    // Keep the native input usable if the browser blocks showPicker.
                  }
                }}
                onChange={(event) =>
                  onChange({
                    ...fields,
                    dates: fields.dates.map((value, row) =>
                      row === index ? event.target.value : value,
                    ),
                  })
                }
              />
            )}
          </FormField>
          {fields.dates.length > 1 && (
            <Button
              variant="secondary"
              size="icon"
              icon="close"
              aria-label={`Remove event date ${index + 1}`}
              onClick={() => {
                onChange({
                  ...fields,
                  dates: fields.dates.filter((_, row) => row !== index),
                });
                window.requestAnimationFrame(() =>
                  document
                    .getElementById(`${dateId}-${Math.max(0, index - 1)}`)
                    ?.focus(),
                );
              }}
            />
          )}
        </div>
      ))}
      {fields.dates.length < maxInquiryDates && (
        <Button
          variant="secondary"
          size="small"
          onClick={() => {
            onChange({ ...fields, dates: [...fields.dates, ""] });
            window.requestAnimationFrame(() =>
              document
                .getElementById(`${dateId}-${fields.dates.length}`)
                ?.focus(),
            );
          }}
        >
          Add another date
        </Button>
      )}
    </fieldset>
  );
}
