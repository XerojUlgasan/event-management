import { FormField, Input, Textarea } from "@event-management/ui";
import {
  inquiryFieldLimits,
  type InquiryFields,
  type InquiryValidationErrors,
} from "../../lib/services/salikha/storefront-intent";

export function StorefrontInquiryFields({
  fields,
  errors,
  onChange,
}: {
  fields: InquiryFields;
  errors: InquiryValidationErrors;
  onChange: (fields: InquiryFields) => void;
}) {
  function update(field: keyof typeof inquiryFieldLimits, value: string) {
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
    </>
  );
}
