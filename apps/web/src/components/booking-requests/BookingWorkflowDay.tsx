import { Button, FormField, Input, Textarea } from "@event-management/ui";
import { catalogCollections } from "@event-management/contracts/organizer-catalog";
import { MAX_SPECIAL_REQUESTS_LENGTH } from "@event-management/contracts/limits/booking-requests";
import type { StorefrontListing } from "../../lib/data/salikha/storefront";
import { setCategory } from "../../lib/services/booking-requests/booking-workflow";
import {
  inquiryChoices,
  inquiryGuestInput,
  inquiryGuestInputPattern,
  type InquiryCollection,
  type InquiryDay,
  type InquirySelections,
  type InquiryValidationErrors,
} from "../../lib/services/salikha/storefront-intent";
import { bookingDateLabel } from "../../lib/utils/booking-requests/booking-dates";
import {
  InquiryCategoryCards,
  InquiryOffering,
  InquirySelectionSummary,
} from "./StorefrontInquirySelections";

export function BookingWorkflowDaySelections({
  day,
  collections,
  items,
  errors,
  onPicker,
  onSelections,
}: {
  day: InquiryDay;
  collections: readonly InquiryCollection[];
  items: readonly StorefrontListing[];
  errors: InquiryValidationErrors;
  onPicker: (collection: InquiryCollection) => void;
  onSelections: (selections: InquirySelections) => void;
}) {
  return collections.map((collection) => {
    const selections = inquiryChoices(day.selections, collection);

    if (!selections.length)
      return (
        <InquiryCategoryCards
          key={collection}
          collections={[collection]}
          onChoose={onPicker}
        />
      );

    return (
      <section
        className="booking-flow-selections"
        key={collection}
        aria-label={catalogCollections[collection]}
      >
        {collection !== "services" &&
          errors[
            `${collection === "packages" ? "package" : "venue"}-${day.id}`
          ] && (
            <p className="ui-field-error" role="alert">
              {
                errors[
                  `${collection === "packages" ? "package" : "venue"}-${day.id}`
                ]
              }
            </p>
          )}
        {selections.map((item, index) => (
          <div
            className="salikha-inquiry-display-item"
            key={`${item.id}-${index}`}
          >
            <InquiryOffering
              item={item}
              listing={items.find((value) => value.id === item.id)}
              collection={collection}
            />
            {collection !== "services" && (
              <Button
                variant="plain"
                size="icon"
                icon="close"
                aria-label={`Remove ${item.name}`}
                onClick={() =>
                  onSelections(setCategory(day.selections, collection, []))
                }
              />
            )}
          </div>
        ))}
        {collection === "services" && (
          <details
            className="salikha-inquiry-more"
            open={
              selections.some(({ id }) =>
                Boolean(
                  errors[`requestedHours-${id}-${day.id}`] ||
                  errors[`serviceNotes-${id}-${day.id}`] ||
                  errors[`service-${id}-${day.id}`],
                ),
              ) ||
              Boolean(errors[`services-${day.id}`]) ||
              undefined
            }
          >
            <summary>Service hours and notes</summary>
            <InquirySelectionSummary
              selections={{ services: day.selections.services }}
              heading="Requested services"
              errors={Object.fromEntries(
                Object.entries(errors)
                  .filter(([key]) => key.endsWith(`-${day.id}`))
                  .map(([key, value]) => [
                    key.slice(0, -(day.id.length + 1)),
                    value,
                  ]),
              )}
              onChange={({ services }) =>
                onSelections({ ...day.selections, services })
              }
            />
          </details>
        )}
        <Button variant="link" onClick={() => onPicker(collection)}>
          {collection === "services"
            ? "Change services"
            : `Change ${collection === "packages" ? "package" : "venue"}`}
        </Button>
      </section>
    );
  });
}

export function BookingWorkflowDayNavigation({
  days,
  activeIndex,
  disabled,
  onDay,
  onDates,
}: {
  days: InquiryDay[];
  activeIndex: number;
  disabled: boolean;
  onDay: (id: string) => void;
  onDates?: () => void;
}) {
  return (
    <div className="booking-flow-daybar">
      {days.length > 1 && (
        <div
          className="booking-flow-day-tabs"
          role="group"
          aria-label="Select event day"
        >
          {days.map((value, index) => (
            <Button
              key={value.id}
              variant={index === activeIndex ? "primary" : "secondary"}
              aria-label={`Day ${index + 1}, ${bookingDateLabel(value.date, true)}`}
              aria-pressed={index === activeIndex}
              disabled={disabled}
              onClick={(event) => {
                onDay(value.id);
                event.currentTarget.scrollIntoView({
                  block: "nearest",
                  inline: "nearest",
                });
              }}
            >
              <strong>Day {index + 1}</strong>
              <small>{bookingDateLabel(value.date)}</small>
            </Button>
          ))}
        </div>
      )}
      <div className="booking-flow-current" aria-live="polite">
        <strong>{bookingDateLabel(days[activeIndex].date, true)}</strong>
        {days.length > 1 && (
          <small>
            Day {activeIndex + 1} of {days.length}
          </small>
        )}
        {onDates && (
          <Button variant="link" onClick={onDates}>
            Edit dates
          </Button>
        )}
      </div>
    </div>
  );
}

export function BookingWorkflowDayFields({
  day,
  errors,
  timeZone,
  onChange,
}: {
  day: InquiryDay;
  errors: InquiryValidationErrors;
  timeZone: string;
  onChange: (changes: Partial<InquiryDay>) => void;
}) {
  return (
    <>
      <FormField
        label="Guests (optional)"
        error={errors[`guestCount-${day.id}`]}
      >
        {(props) => (
          <Input
            {...props}
            type="text"
            inputMode="numeric"
            pattern={inquiryGuestInputPattern}
            name="guestCount"
            autoComplete="off"
            value={day.guestCount}
            onChange={(event) => {
              const guestCount = event.target.value;

              if (inquiryGuestInput.test(guestCount)) onChange({ guestCount });
            }}
          />
        )}
      </FormField>
      <details
        className="salikha-inquiry-more"
        open={
          Boolean(errors[`startTime-${day.id}`] || errors[`notes-${day.id}`]) ||
          undefined
        }
      >
        <summary>Time and notes</summary>
        <div className="salikha-inquiry-form">
          <FormField
            label="Start time (optional)"
            description={timeZone}
            error={errors[`startTime-${day.id}`]}
          >
            {(props) => (
              <Input
                {...props}
                type="time"
                name="startTime"
                autoComplete="off"
                value={day.startTime ?? ""}
                onChange={(event) =>
                  onChange({ startTime: event.target.value })
                }
              />
            )}
          </FormField>
          <FormField
            label="Day notes (optional)"
            error={errors[`notes-${day.id}`]}
          >
            {(props) => (
              <Textarea
                {...props}
                rows={2}
                name="dayNotes"
                maxLength={MAX_SPECIAL_REQUESTS_LENGTH}
                value={day.notes}
                onChange={(event) => onChange({ notes: event.target.value })}
              />
            )}
          </FormField>
        </div>
      </details>
    </>
  );
}
