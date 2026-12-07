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
} from "../../../lib/services/salikha/storefront-intent";
import { earliestSelectableEventDate } from "../../../lib/utils/booking-requests/booking-dates";

export function StorefrontInquiryFields({
  fields,
  catalogVenue,
  onChange,
}: {
  fields: InquiryFields;
  catalogVenue?: string;
  onChange: (fields: InquiryFields) => void;
}) {
  const earliest = earliestSelectableEventDate();

  function update(
    field: keyof typeof inquiryFieldLimits | "guestCount",
    value: string,
  ) {
    onChange({ ...fields, [field]: value });
  }

  return (
    <>
      <FormField label="Event type">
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
      <fieldset className="salikha-inquiry-dates">
        <legend>Preferred dates</legend>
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
          <FormField label="Preferred dates or months (optional)">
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
                  index === 0
                    ? "Event date (optional)"
                    : `Event date ${index + 1}`
                }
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
        <FormField label="Contact name">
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
        <FormField label="Phone number">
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
        <FormField label="Guest count (optional)">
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
        <FormField label="Budget (optional)">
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
      <FormField label="What help do you need? (optional)">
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
