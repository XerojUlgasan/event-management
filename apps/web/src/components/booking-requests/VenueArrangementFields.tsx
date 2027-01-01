import { customerVenueSchema } from "@event-management/contracts/booking-requests";
import { FormField, Input, Textarea } from "@event-management/ui";
import {
  MAX_CONTACT_NAME_LENGTH,
  MAX_PREFERRED_VENUE_LOCATION_LENGTH,
  MAX_SPECIAL_REQUESTS_LENGTH,
} from "@event-management/contracts/limits/booking-requests";

export type CustomerVenueDraft = {
  name: string;
  address: string;
  instructions: string;
};

export function VenueArrangementFields({
  value,
  onChange,
  validate = false,
}: {
  value: CustomerVenueDraft;
  onChange: (value: CustomerVenueDraft) => void;
  validate?: boolean;
}) {
  const parsed = customerVenueSchema.safeParse(value);

  const errorFor = (field: keyof CustomerVenueDraft) =>
    validate &&
    !parsed.success &&
    parsed.error.issues.some((issue) => issue.path[0] === field)
      ? `Enter valid venue ${field}.`
      : undefined;

  return (
    <div className="choice-venue-details">
      <FormField label="Venue name" error={errorFor("name")}>
        {(field) => (
          <Input
            {...field}
            value={value.name}
            maxLength={MAX_CONTACT_NAME_LENGTH}
            onChange={(event) =>
              onChange({ ...value, name: event.currentTarget.value })
            }
          />
        )}
      </FormField>
      <FormField label="Venue address" error={errorFor("address")}>
        {(field) => (
          <Input
            {...field}
            value={value.address}
            maxLength={MAX_PREFERRED_VENUE_LOCATION_LENGTH}
            onChange={(event) =>
              onChange({ ...value, address: event.currentTarget.value })
            }
          />
        )}
      </FormField>
      <FormField
        label="Venue instructions (optional)"
        error={errorFor("instructions")}
      >
        {(field) => (
          <Textarea
            {...field}
            value={value.instructions}
            maxLength={MAX_SPECIAL_REQUESTS_LENGTH}
            onChange={(event) =>
              onChange({ ...value, instructions: event.currentTarget.value })
            }
          />
        )}
      </FormField>
    </div>
  );
}

export function VenueArrangementSummary({
  kind,
  customerVenue,
}: {
  kind?: string;
  customerVenue?: {
    name: string;
    address: string;
    instructions?: string | null;
  } | null;
}) {
  if (kind === "help_requested") return <p>Help finding a venue requested</p>;

  if (kind !== "customer_provided") return null;

  return (
    <div>
      <strong>Customer-provided venue</strong>
      {customerVenue?.name && <p>{customerVenue.name}</p>}
      {customerVenue?.address && <p>{customerVenue.address}</p>}
      {customerVenue?.instructions && <p>{customerVenue.instructions}</p>}
    </div>
  );
}
