import {
  additionalGuests,
  packageServiceTimeError,
} from "@event-management/contracts/booking-day-choices";
import { useId, type ReactNode } from "react";
import {
  Button,
  FormField,
  Input,
  Textarea,
  PriceSummaryCard,
  PriceSummaryRow,
  QuantityStepper,
} from "@event-management/ui";
import type { PackageAddon } from "@event-management/contracts/catalog-service-terms";
import { MAX_PACKAGE_ADDON_QUANTITY } from "@event-management/contracts/limits/booking-requests";
import type { BookingEventDay } from "@event-management/contracts/booking-requests";
import {
  MAX_BOOKING_ADDON_HOURS,
  MAX_SPECIAL_REQUESTS_LENGTH,
} from "@event-management/contracts/limits/booking-requests";
import type { InquiryCatalogItem } from "@event-management/contracts/inquiry-desk";
import { formatQuotationMoney } from "../../lib/utils/formatting/money";
import { InquiryCatalogThumbnail } from "./InquiryCatalogThumbnail";
import { PlanningItemIdentity } from "./PlanningItemIdentity";

export type DayEditorService = Omit<
  BookingEventDay["services"][number],
  "serviceVersionId" | "latestServiceVersionId" | "serviceLineId"
> & {
  serviceLineId?: string;
  addons?: PackageAddon[];
  addonQuantities?: { addonId: string; quantity: number }[];
  allowExtraGuests?: boolean;
  allowExtraHours?: boolean;
  extraPaxRateMinor?: number | null;
  extraHourRateMinor?: number | null;
};

export function serviceChoiceSummaryParts(
  service: DayEditorService,
  compact = false,
) {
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
      : compact && additional === 0
        ? ` (${included} included)`
        : ` (${included} included + ${additional} additional)`;

  return [
    (service.addPriceMinor ?? 0) > 0 &&
      `Package option: ${formatQuotationMoney(service.addPriceMinor!)}`,
    pax != null &&
      `${pax} guests${extras(service.includedPax, additionalGuests(pax, basePax))}`,
    hours != null &&
      `${hours} ${hours === 1 ? "hour" : "hours"}${extras(service.includedMinutes == null ? null : baseMinutes / 60, Math.max(0, hours - baseMinutes / 60))}`,
    service.included &&
      service.allowExtraGuests !== undefined &&
      `Extra guests: ${service.allowExtraGuests ? (service.extraPaxRateMinor == null ? "Price on request" : `${formatQuotationMoney(service.extraPaxRateMinor)} per guest`) : "Not available"}`,
    service.included &&
      service.allowExtraHours !== undefined &&
      `Extra hours: ${service.allowExtraHours ? (service.extraHourRateMinor == null ? "Price on request" : `${formatQuotationMoney(service.extraHourRateMinor)} per hour`) : "Not available"}`,
  ].filter((part): part is string => typeof part === "string");
}

export function serviceChoiceSummary(service: DayEditorService) {
  return serviceChoiceSummaryParts(service).join(" · ");
}

export function InquiryServiceRow({
  service,
  packageMinutes,
  item,
  organizerId,
  inquiryId,
  onChange,
  onRemove,
  versionAction,
  customer = false,
}: {
  service: DayEditorService;
  packageMinutes?: number | null;
  item?: InquiryCatalogItem;
  organizerId: string;
  inquiryId: string;
  onChange: (patch: Partial<DayEditorService>) => void;
  onRemove: () => void;
  versionAction?: ReactNode;
  customer?: boolean;
}) {
  const nameId = useId();
  const timeError = packageServiceTimeError(
    packageMinutes ?? null,
    service.requestedHours,
  );
  const allowance =
    service.includedMinutes == null
      ? null
      : Math.min(service.includedMinutes, packageMinutes ?? Infinity) / 60;
  const maxHours = Math.min(
    MAX_BOOKING_ADDON_HOURS,
    (packageMinutes ?? Infinity) / 60,
  );

  return (
    <li className="planning-service-row">
      <PlanningItemIdentity
        entity="service"
        id={service.serviceId}
        name={service.name}
        draftService={customer ? service : undefined}
      >
        <InquiryCatalogThumbnail
          customer={customer}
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
        </div>
      </PlanningItemIdentity>
      {versionAction && (
        <div className="planning-service-item">{versionAction}</div>
      )}
      <div className="planning-service-quantity">
        <FormField label="Total hours" error={timeError ?? undefined}>
          {(field) => (
            <Input
              {...field}
              type="number"
              disabled={
                service.included && !service.allowExtraHours && !timeError
              }
              min={
                service.included
                  ? (allowance ?? Number.MIN_VALUE)
                  : Number.MIN_VALUE
              }
              step="any"
              max={maxHours}
              value={service.requestedHours ?? ""}
              placeholder={
                service.included && allowance != null
                  ? String(allowance)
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
        <FormField label="Total guests">
          {(field) => (
            <Input
              {...field}
              type="number"
              disabled={service.included && !service.allowExtraGuests}
              min={service.included ? (service.includedPax ?? 1) : 1}
              max={2147483647}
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
      {customer && !!service.addons?.some((addon) => addon.unit === "item") && (
        <PriceSummaryCard
          title="Service add-ons"
          headingLevel={3}
          className="planning-service-item"
        >
          {service.addons
            .filter((addon) => addon.unit === "item")
            .map((addon) => (
              <PriceSummaryRow
                key={addon.id}
                label={addon.label}
                hint={`${formatQuotationMoney(addon.priceMinor)} per ${addon.unit}`}
              >
                <QuantityStepper
                  label={`${service.name}: ${addon.label}`}
                  max={MAX_PACKAGE_ADDON_QUANTITY}
                  value={
                    service.addonQuantities?.find(
                      (choice) => choice.addonId === addon.id,
                    )?.quantity ?? 0
                  }
                  onChange={(quantity) =>
                    onChange({
                      addonQuantities: [
                        ...(service.addonQuantities ?? []).filter(
                          (choice) => choice.addonId !== addon.id,
                        ),
                        ...(quantity > 0
                          ? [{ addonId: addon.id, quantity }]
                          : []),
                      ],
                    })
                  }
                />
              </PriceSummaryRow>
            ))}
        </PriceSummaryCard>
      )}
      {!customer &&
        service.addons
          ?.filter((addon) => addon.unit === "item")
          .map((addon) => (
            <FormField
              key={addon.id}
              className="planning-service-item"
              label={`${service.name}: ${addon.label} (${formatQuotationMoney(addon.priceMinor)} per ${addon.unit})`}
            >
              {(field) => (
                <Input
                  {...field}
                  type="number"
                  min="0"
                  max={MAX_PACKAGE_ADDON_QUANTITY}
                  step="1"
                  value={
                    service.addonQuantities?.find(
                      (choice) => choice.addonId === addon.id,
                    )?.quantity ?? 0
                  }
                  onChange={(event) => {
                    const quantity = event.target.valueAsNumber;
                    onChange({
                      addonQuantities: [
                        ...(service.addonQuantities ?? []).filter(
                          (choice) => choice.addonId !== addon.id,
                        ),
                        ...(quantity > 0
                          ? [{ addonId: addon.id, quantity }]
                          : []),
                      ],
                    });
                  }}
                />
              )}
            </FormField>
          ))}
      {customer &&
        service.addons
          ?.filter((addon) => addon.unit !== "item")
          .map((addon) => (
            <p key={addon.id} className="planning-muted">
              {addon.label}: not available as a separate selection.
            </p>
          ))}
      {!(
        customer &&
        service.included &&
        (service.addPriceMinor ?? 0) === 0
      ) && (
        <Button
          variant="secondary"
          size="icon"
          icon="trash"
          className="planning-service-remove"
          aria-label={`Remove ${service.name}`}
          onClick={onRemove}
        />
      )}
      {!customer && (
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
      )}
    </li>
  );
}
