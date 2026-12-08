import { useId } from "react";
import {
  Button,
  FormField,
  Input,
  Select,
  Textarea,
} from "@event-management/ui";
import {
  inquiryFieldLimits,
  maxInquiryDates,
  maxInquiryGuests,
  type InquiryFields,
  type InquiryValidationErrors,
} from "../../lib/services/salikha/storefront-intent";
import { earliestSelectableEventDate } from "../../lib/utils/booking-requests/booking-dates";

export function StorefrontInquiryFields({
  fields,
  errors,
  catalogVenue,
  onChange,
}: {
  fields: InquiryFields;
  errors: InquiryValidationErrors;
  catalogVenue?: string;
  onChange: (fields: InquiryFields) => void;
}) {
  const earliest = earliestSelectableEventDate();
  const dateGroupErrorId = useId();

  function update(
    field: keyof typeof inquiryFieldLimits | "guestCount",
    value: string,
  ) {
    onChange({ ...fields, [field]: value });
  }

  return (
    <>
      <FormField label="Event type" error={errors.eventType}>
        {(props) => (
          <Input
            {...props}
            name="eventType"
            required
            maxLength={inquiryFieldLimits.eventType}
            value={fields.eventType}
            onChange={(event) => update("eventType", event.target.value)}
          />
        )}
      </FormField>
      <fieldset
        className="salikha-inquiry-dates"
        aria-describedby={errors.dates ? dateGroupErrorId : undefined}
        aria-invalid={errors.dates ? true : undefined}
        tabIndex={errors.dates ? -1 : undefined}
      >
        <legend>Preferred dates</legend>
        {errors.dates && (
          <small className="ui-field-error" id={dateGroupErrorId}>
            {errors.dates}
          </small>
        )}
        <label className="salikha-inquiry-check">
          <Input
            variant="plain"
            type="checkbox"
            name="dateFlexible"
            checked={fields.dateFlexible}
            onChange={(event) =>
              onChange({ ...fields, dateFlexible: event.target.checked })
            }
          />
          My date is flexible
        </label>
        {fields.dateFlexible && (
          <FormField
            label="Preferred dates or months (optional)"
            error={errors.datePreference}
          >
            {(props) => (
              <Input
                {...props}
                name="datePreference"
                maxLength={inquiryFieldLimits.datePreference}
                value={fields.datePreference}
                onChange={(event) =>
                  update("datePreference", event.target.value)
                }
              />
            )}
          </FormField>
        )}
        {!fields.dateFlexible &&
          fields.dates.map((date, index) => (
            <div className="salikha-inquiry-date" key={index}>
              <FormField
                label={
                  fields.dates.length === 1
                    ? "Event date (optional)"
                    : `Event date ${index + 1}`
                }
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
              {index > 0 && (
                <Button
                  variant="secondary"
                  size="icon"
                  icon="close"
                  aria-label={`Remove event date ${index + 1}`}
                  onClick={() =>
                    onChange({
                      ...fields,
                      dates: fields.dates.filter((_, row) => row !== index),
                    })
                  }
                />
              )}
            </div>
          ))}
        {!fields.dateFlexible && fields.dates.length < maxInquiryDates && (
          <Button
            variant="secondary"
            size="small"
            onClick={() =>
              onChange({ ...fields, dates: [...fields.dates, ""] })
            }
          >
            Add another date
          </Button>
        )}
      </fieldset>
      <div className="salikha-inquiry-pair">
        <FormField label="Contact name" error={errors.contactName}>
          {(props) => (
            <Input
              {...props}
              name="contactName"
              autoComplete="name"
              required
              maxLength={inquiryFieldLimits.contactName}
              value={fields.contactName}
              onChange={(event) => update("contactName", event.target.value)}
            />
          )}
        </FormField>
        <FormField label="Phone number" error={errors.phoneNumber}>
          {(props) => (
            <Input
              {...props}
              name="phoneNumber"
              type="tel"
              autoComplete="tel"
              required
              maxLength={inquiryFieldLimits.phoneNumber}
              value={fields.phoneNumber}
              onChange={(event) => update("phoneNumber", event.target.value)}
            />
          )}
        </FormField>
      </div>
      {!catalogVenue && (
        <FormField label="Venue plans (optional)">
          {(props) => (
            <Select
              {...props}
              name="venueMode"
              value={fields.venueMode}
              onChange={(event) => {
                const value = event.target.value;
                const venueMode =
                  value === "outside" || value === "need_venue" ? value : "";

                onChange({ ...fields, venueMode, venueDetails: "" });
              }}
            >
              <option value="">Choose venue plans</option>
              <option value="outside">I have a venue</option>
              <option value="need_venue">I still need a venue</option>
            </Select>
          )}
        </FormField>
      )}
      {!catalogVenue && fields.venueMode && (
        <FormField
          label={
            fields.venueMode === "outside"
              ? "Venue name or location (optional)"
              : "Preferred venue location (optional)"
          }
          error={errors.venueDetails}
        >
          {(props) => (
            <Input
              {...props}
              name="venueDetails"
              maxLength={inquiryFieldLimits.venueDetails}
              value={fields.venueDetails}
              onChange={(event) => update("venueDetails", event.target.value)}
            />
          )}
        </FormField>
      )}
      <div className="salikha-inquiry-pair">
        <FormField label="Guest count (optional)" error={errors.guestCount}>
          {(props) => (
            <Input
              {...props}
              name="guestCount"
              type="number"
              min={1}
              max={maxInquiryGuests}
              step={1}
              value={fields.guestCount}
              onChange={(event) => update("guestCount", event.target.value)}
            />
          )}
        </FormField>
        <FormField label="Budget (optional)" error={errors.budget}>
          {(props) => (
            <Input
              {...props}
              name="budget"
              maxLength={inquiryFieldLimits.budget}
              value={fields.budget}
              onChange={(event) => update("budget", event.target.value)}
            />
          )}
        </FormField>
      </div>
      <FormField
        label="What help do you need? (optional)"
        error={errors.details}
      >
        {(props) => (
          <Textarea
            {...props}
            name="details"
            rows={3}
            maxLength={inquiryFieldLimits.details}
            value={fields.details}
            onChange={(event) => update("details", event.target.value)}
          />
        )}
      </FormField>
    </>
  );
}
