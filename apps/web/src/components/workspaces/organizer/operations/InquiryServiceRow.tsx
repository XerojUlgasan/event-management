import { useState } from "react";
import { Button, FormField, Input, Textarea } from "@event-management/ui";
import type { BookingEventDay } from "@event-management/contracts/booking-requests";
import {
  MAX_BOOKING_ADDON_HOURS,
  MAX_SPECIAL_REQUESTS_LENGTH,
} from "@event-management/contracts/limits/booking-requests";
import type { InquiryCatalogItem } from "@event-management/contracts/inquiry-desk";
import { InquiryCatalogThumbnail } from "../../../booking-requests/InquiryCatalogThumbnail";

type Service = BookingEventDay["services"][number];

export function InquiryServiceRow({
  service,
  item,
  organizerId,
  inquiryId,
  onChange,
  onRemove,
}: {
  service: Service;
  item?: InquiryCatalogItem;
  organizerId: string;
  inquiryId: string;
  onChange: (patch: Partial<Service>) => void;
  onRemove: () => void;
}) {
  const [noteOpen, setNoteOpen] = useState(!!service.notes);

  return (
    <li className="planning-service-row">
      <InquiryCatalogThumbnail
        organizerId={organizerId}
        inquiryId={inquiryId}
        kind="service"
        id={service.serviceId}
        name={service.name}
        item={item}
      />
      <div className="planning-service-name">
        <strong>{service.name}</strong>
        {!noteOpen && (
          <Button variant="link" onClick={() => setNoteOpen(true)}>
            Add note
          </Button>
        )}
      </div>
      <div className="planning-service-quantity">
        <FormField label="Hours">
          {(field) => (
            <Input
              {...field}
              type="number"
              min="0"
              step="any"
              max={MAX_BOOKING_ADDON_HOURS}
              value={service.requestedHours ?? ""}
              onChange={(event) =>
                onChange({
                  requestedHours: event.target.value
                    ? event.target.valueAsNumber
                    : null,
                })
              }
            />
          )}
        </FormField>
        <FormField label="Guests">
          {(field) => (
            <Input
              {...field}
              type="number"
              min="1"
              max="2147483647"
              value={service.requestedPax ?? ""}
              onChange={(event) =>
                onChange({
                  requestedPax: event.target.value
                    ? event.target.valueAsNumber
                    : null,
                })
              }
            />
          )}
        </FormField>
      </div>
      <Button
        variant="secondary"
        size="icon"
        icon="trash"
        className="planning-service-remove"
        aria-label={`Remove ${service.name}`}
        onClick={onRemove}
      />
      {noteOpen && (
        <FormField
          label={`Note for ${service.name}`}
          className="planning-service-note"
        >
          {(field) => (
            <Textarea
              {...field}
              autoFocus={!service.notes}
              rows={2}
              maxLength={MAX_SPECIAL_REQUESTS_LENGTH}
              value={service.notes ?? ""}
              onChange={(event) => onChange({ notes: event.target.value })}
            />
          )}
        </FormField>
      )}
    </li>
  );
}
