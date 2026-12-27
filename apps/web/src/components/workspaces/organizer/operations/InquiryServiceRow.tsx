import { additionalGuests } from "@event-management/contracts/booking-day-choices";
import { useId } from "react";
import { Button, FormField, Input, Textarea } from "@event-management/ui";
import type { BookingEventDay } from "@event-management/contracts/booking-requests";
import {
  MAX_BOOKING_ADDON_HOURS,
  MAX_SPECIAL_REQUESTS_LENGTH,
} from "@event-management/contracts/limits/booking-requests";
import type { InquiryCatalogItem } from "@event-management/contracts/inquiry-desk";
import { formatQuotationMoney } from "../../../../lib/utils/formatting/money";
import { InquiryCatalogThumbnail } from "../../../booking-requests/InquiryCatalogThumbnail";

type Service = BookingEventDay["services"][number] & {
  allowExtraGuests?: boolean;
  allowExtraHours?: boolean;
  extraPaxRateMinor?: number | null;
  extraHourRateMinor?: number | null;
};

export function serviceChoiceSummary(service: Service) {
  const basePax = service.includedPax ?? 0;
  const baseMinutes = service.includedMinutes ?? 0;
  const pax =
    service.requestedPax ?? (service.included ? service.includedPax : null);
  const hours =
    service.requestedHours ??
    (service.included && service.includedMinutes !== null
      ? baseMinutes / 60
      : null);

  const extras = (included: number | null, additional: number) =>
    included == null
      ? ""
      : ` (${included} included + ${additional} additional)`;

  return [
    pax != null &&
      `${pax} guests${extras(service.includedPax, additionalGuests(pax, basePax))}`,
    hours != null &&
      `${hours} ${hours === 1 ? "hour" : "hours"}${extras(service.includedMinutes == null ? null : baseMinutes / 60, Math.max(0, hours - baseMinutes / 60))}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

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
  const nameId = useId();
  const maximumHours =
    service.maximumMinutes == null
      ? MAX_BOOKING_ADDON_HOURS
      : Math.min(MAX_BOOKING_ADDON_HOURS, service.maximumMinutes / 60);
  const maximumPax = service.maximumPax ?? 2147483647;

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
        <strong id={nameId}>{service.name}</strong>
        {service.included && <small>{serviceChoiceSummary(service)}</small>}
        {service.included && service.allowExtraGuests !== undefined && (
          <small>
            Extra guests:{" "}
            {service.allowExtraGuests
              ? service.extraPaxRateMinor == null
                ? "Price on request"
                : `${formatQuotationMoney(service.extraPaxRateMinor)} per guest`
              : "Not available"}
          </small>
        )}
        {service.included && service.allowExtraHours !== undefined && (
          <small>
            Extra hours:{" "}
            {service.allowExtraHours
              ? service.extraHourRateMinor == null
                ? "Price on request"
                : `${formatQuotationMoney(service.extraHourRateMinor)} per hour`
              : "Not available"}
          </small>
        )}
      </div>
      <div className="planning-service-quantity">
        <FormField
          label="Total hours"
          description={
            service.maximumMinutes != null
              ? `Maximum ${service.maximumMinutes / 60} hr`
              : undefined
          }
        >
          {(field) => (
            <Input
              {...field}
              type="number"
              min={Number.MIN_VALUE}
              step="any"
              max={maximumHours}
              value={service.requestedHours ?? ""}
              placeholder={
                service.included && service.includedMinutes != null
                  ? String(service.includedMinutes / 60)
                  : undefined
              }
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
        <FormField
          label="Total guests"
          description={
            service.maximumPax != null
              ? `Maximum ${maximumPax} guests`
              : undefined
          }
        >
          {(field) => (
            <Input
              {...field}
              type="number"
              min="1"
              max={maximumPax}
              value={service.requestedPax ?? ""}
              placeholder={
                service.included ? String(service.includedPax ?? "") : undefined
              }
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
      <FormField label="Note (optional)" className="planning-service-note">
        {(field) => (
          <Textarea
            {...field}
            aria-labelledby={`${field["aria-labelledby"]} ${nameId}`}
            rows={1}
            maxLength={MAX_SPECIAL_REQUESTS_LENGTH}
            value={service.notes ?? ""}
            onChange={(event) => onChange({ notes: event.target.value })}
          />
        )}
      </FormField>
    </li>
  );
}
