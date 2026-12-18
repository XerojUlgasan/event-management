import { PH_MOBILE_COUNTRY_CODE } from "@event-management/contracts/philippine-mobile";
import { FormField, Input, InputGroup, Textarea } from "@event-management/ui";
import {
  inquiryFieldLimits,
  inquiryLetterInput,
  normalizeBookingMobile,
  type InquiryFields,
  type InquiryValidationErrors,
} from "../../lib/services/salikha/storefront-intent";

export function StorefrontInquiryFields({
  fields,
  errors,
  onChange,
  manual = false,
}: {
  fields: InquiryFields;
  errors: InquiryValidationErrors;
  onChange: (fields: InquiryFields) => void;
  manual?: boolean;
}) {
  function update(field: keyof typeof inquiryFieldLimits, value: string) {
    onChange({ ...fields, [field]: value });
  }

  function updateLetters(field: "eventType" | "contactName", value: string) {
    if (inquiryLetterInput.test(value)) update(field, value);
  }

  return (
    <>
      <FormField label="Event type" error={errors.eventType}>
        {(props) => (
          <Input
            {...props}
            name="eventType"
            list={manual ? "booking-event-types" : undefined}
            required
            maxLength={inquiryFieldLimits.eventType}
            value={fields.eventType}
            onChange={(event) => updateLetters("eventType", event.target.value)}
          />
        )}
      </FormField>
      {manual && (
        <datalist id="booking-event-types">
          <option value="Birthday" />
          <option value="Wedding" />
          <option value="Corporate" />
        </datalist>
      )}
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
              onChange={(event) =>
                updateLetters("contactName", event.target.value)
              }
            />
          )}
        </FormField>
        <FormField
          label="Phone number"
          description="Enter 10 digits starting with 9 after +63."
          error={errors.phoneNumber}
        >
          {(props) => (
            <InputGroup
              leading={<span aria-hidden="true">{PH_MOBILE_COUNTRY_CODE}</span>}
            >
              <Input
                {...props}
                name="phoneNumber"
                variant="plain"
                type="tel"
                inputMode="numeric"
                autoComplete="tel-national"
                required
                value={normalizeBookingMobile(fields.phoneNumber)}
                onChange={(event) => {
                  const value = event.target.value;
                  const digits = normalizeBookingMobile(value);

                  if (!value || /^9[0-9]{0,9}$/.test(digits))
                    update("phoneNumber", digits);
                }}
              />
            </InputGroup>
          )}
        </FormField>
      </div>
      <details
        className="salikha-inquiry-more"
        open={Boolean(errors.budget || errors.details) || undefined}
      >
        <summary>Budget and special requests</summary>
        <div className="salikha-inquiry-form">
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
          <FormField label="Event details (optional)" error={errors.details}>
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
