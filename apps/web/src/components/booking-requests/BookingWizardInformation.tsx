import { FormField, Input, Textarea } from "@event-management/ui";
import {
  MAX_CONTACT_NAME_LENGTH,
  MAX_EVENT_TYPE_LENGTH,
  MAX_PHONE_NUMBER_LENGTH,
  MAX_SPECIAL_REQUESTS_LENGTH,
} from "@event-management/contracts/limits/booking-requests";
import { isValidPhoneNumber } from "@event-management/contracts/booking-draft";
import { useId } from "react";
import "../../styles/booking-requests/booking-wizard-information.css";

export type InfoData = {
  eventType: string;
  customEventType: string;
  contactName: string;
  phoneNumber: string;
  budget: string;
  specialRequests: string;
};

export function eventLabel(data: InfoData): string {
  return (
    data.eventType === "__other__" ? data.customEventType : data.eventType
  ).trim();
}

export function infoError(data: InfoData): string {
  if (
    !eventLabel(data) ||
    eventLabel(data).includes("\0") ||
    eventLabel(data).length > MAX_EVENT_TYPE_LENGTH
  )
    return "Enter an event type.";

  if (
    !data.contactName.trim() ||
    data.contactName.includes("\0") ||
    data.contactName.trim().length > MAX_CONTACT_NAME_LENGTH
  )
    return "Enter a valid contact name.";

  if (!isValidPhoneNumber(data.phoneNumber))
    return "Enter a phone number with 7 to 15 digits.";

  if (
    data.budget.includes("\0") ||
    data.specialRequests.includes("\0") ||
    data.budget.trim().length > MAX_EVENT_TYPE_LENGTH ||
    data.specialRequests.trim().length > MAX_SPECIAL_REQUESTS_LENGTH
  )
    return "Check the budget and note lengths.";

  return "";
}

const options = [
  {
    value: "Birthday",
    icon: (
      <>
        <path d="M3 20h18M4 20v-8a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v8M4 14q2 4 4 0 2 4 4 0 2 4 4 0 2 4 4 0M8 10V7m8 3V7m-4 3V5M8 4V3m8 1V3m-4-1V1" />
      </>
    ),
  },
  {
    value: "Wedding",
    icon: (
      <>
        <circle cx="8.5" cy="13.5" r="6" />
        <circle cx="15.5" cy="13.5" r="6" />
        <path d="m12 6-2.7-3 1-1h3.4l1 1z" />
      </>
    ),
  },
  {
    value: "Corporate",
    icon: (
      <>
        <rect x="2" y="7" width="20" height="14" rx="2.5" />
        <path d="M8 7V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v3M2 12q10 5 20 0m-10 1v3" />
      </>
    ),
  },
  {
    value: "__other__",
    label: "Other",
    icon: (
      <>
        <circle cx="5" cy="12" r="1" />
        <circle cx="12" cy="12" r="1" />
        <circle cx="19" cy="12" r="1" />
      </>
    ),
  },
];

export function BookingWizardInformation({
  data,
  onChange,
  validate,
}: {
  data: InfoData;
  onChange: (value: InfoData) => void;
  validate: boolean;
}) {
  const id = useId();

  const update = (patch: Partial<InfoData>) => onChange({ ...data, ...patch });

  const eventError = validate && !data.eventType;
  const nameError =
    validate && !data.contactName.trim() ? "Enter a contact name." : undefined;
  const phoneError =
    validate && !isValidPhoneNumber(data.phoneNumber)
      ? "Enter a phone number with 7 to 15 digits."
      : undefined;

  return (
    <div className="wizard-info">
      <fieldset
        className="wizard-info__types"
        aria-describedby={eventError ? `${id}-event-error` : undefined}
      >
        <legend>Event type</legend>
        <div className="wizard-info__choices">
          {options.map((option, index) => (
            <label className="wizard-info__choice" key={option.value}>
              <Input
                variant="plain"
                type="radio"
                name={`${id}-event`}
                value={option.value}
                checked={data.eventType === option.value}
                aria-invalid={eventError && index === 0 ? true : undefined}
                onChange={() => update({ eventType: option.value })}
              />
              <span className="wizard-info__choice-content">
                <span className="wizard-info__icon" aria-hidden="true">
                  <svg
                    width="25"
                    height="25"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    {option.icon}
                  </svg>
                </span>
                {option.label || option.value}
              </span>
            </label>
          ))}
        </div>
        {eventError && (
          <small className="wizard-info__error" id={`${id}-event-error`}>
            Select an event type.
          </small>
        )}
      </fieldset>
      {data.eventType === "__other__" && (
        <FormField
          label="Your event type"
          error={
            validate && !data.customEventType.trim()
              ? "Enter an event type."
              : undefined
          }
        >
          {(props) => (
            <Input
              {...props}
              value={data.customEventType}
              maxLength={MAX_EVENT_TYPE_LENGTH}
              onChange={(event) =>
                update({ customEventType: event.target.value })
              }
            />
          )}
        </FormField>
      )}
      <div className="wizard-info__grid">
        <FormField label="Contact name" error={nameError || undefined}>
          {(props) => (
            <Input
              {...props}
              autoComplete="name"
              maxLength={MAX_CONTACT_NAME_LENGTH}
              placeholder="Full name"
              name="contactName"
              value={data.contactName}
              onChange={(event) =>
                update({
                  contactName: event.target.value,
                })
              }
            />
          )}
        </FormField>
        <FormField label="Phone number" error={phoneError}>
          {(props) => (
            <Input
              {...props}
              name="phoneNumber"
              type="tel"
              autoComplete="tel"
              maxLength={MAX_PHONE_NUMBER_LENGTH}
              value={data.phoneNumber}
              onChange={(event) => update({ phoneNumber: event.target.value })}
            />
          )}
        </FormField>
        <FormField
          label="Budget (optional)"
          error={
            validate && data.budget.trim().length > MAX_EVENT_TYPE_LENGTH
              ? "Check the budget length."
              : undefined
          }
        >
          {(props) => (
            <Input
              {...props}
              maxLength={MAX_EVENT_TYPE_LENGTH}
              name="budget"
              placeholder="Amount or range"
              value={data.budget}
              onChange={(event) => update({ budget: event.target.value })}
            />
          )}
        </FormField>
        <FormField
          label="Special requests (optional)"
          error={
            validate &&
            data.specialRequests.trim().length > MAX_SPECIAL_REQUESTS_LENGTH
              ? "Check the note length."
              : undefined
          }
        >
          {(props) => (
            <Textarea
              {...props}
              rows={1}
              name="requests"
              placeholder="Anything we should know?"
              maxLength={MAX_SPECIAL_REQUESTS_LENGTH}
              value={data.specialRequests}
              onChange={(event) =>
                update({ specialRequests: event.target.value })
              }
            />
          )}
        </FormField>
      </div>
    </div>
  );
}
