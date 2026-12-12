import { useRef } from "react";
import { FormField, Input, Select, Textarea } from "@event-management/ui";
import {
  inquiryFieldLimits,
  maxInquiryGuests,
  type InquiryFields,
  type InquiryValidationErrors,
} from "../../lib/services/salikha/storefront-intent";
import { InquiryDateFields } from "./InquiryDateFields";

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
  const showOptional = useRef(
    Boolean(
      fields.guestCount ||
      fields.budget ||
      fields.details ||
      (!catalogVenue && fields.venueMode),
    ),
  );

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
      <InquiryDateFields fields={fields} errors={errors} onChange={onChange} />
      <details className="salikha-inquiry-more" open={showOptional.current}>
        <summary>More event details (optional)</summary>
        <div className="salikha-inquiry-form">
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
                      value === "outside" || value === "need_venue"
                        ? value
                        : "";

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
                  onChange={(event) =>
                    update("venueDetails", event.target.value)
                  }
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
        </div>
      </details>
    </>
  );
}
