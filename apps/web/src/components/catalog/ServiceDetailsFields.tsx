import type { ReactNode } from "react";
import type { ServiceContent } from "@event-management/contracts/catalog";
import {
  EVENT_TYPE_LABELS,
  EVENT_TYPES,
  type EventType,
} from "@event-management/contracts/catalog-filters";
import {
  SERVICE_CATEGORIES,
  type ServiceCategory,
} from "@event-management/contracts/catalog-service-terms";
import { MAX_CATALOG_TEXT_LENGTH } from "@event-management/contracts/limits/catalog";
import { FormField, Input, Select, Textarea } from "@event-management/ui";
import { serviceTermsFieldErrors } from "../../lib/utils/catalog/service-terms";

import { NumberField, PricingFields, type ServiceDraft } from "./PricingFields";

export type { ServiceDraft } from "./PricingFields";

type Change = (content: ServiceDraft) => void;

const CATEGORY_LABELS: Record<ServiceCategory, string> = {
  catering: "Catering",
  hosting: "Hosting",
  photography: "Photography",
  videography: "Videography",
  decoration: "Decoration",
  entertainment: "Entertainment",
  makeup: "Makeup",
  attire: "Attire",
  transport: "Transport",
  audio_visual: "Audio & visual",
  planning: "Planning",
  other: "Other",
};

const UNIT_OPTIONS = ["Teams", "Units", "Items", "Staff"];

export function ServiceDetailsFields({
  content,
  onChange,
  photos,
}: {
  content: ServiceDraft;
  onChange: Change;
  photos: ReactNode;
}) {
  const errors = serviceTermsFieldErrors(content);

  const set = (patch: Partial<ServiceContent>) =>
    onChange({ ...content, ...patch });

  const unit = content.availableUnit ?? "";

  return (
    <>
      <section className="pes-section">
        <h3>Service details</h3>
        <div className="form-grid">
          <FormField className="full" label="Service name">
            {(field) => (
              <Input
                {...field}
                data-editor-name
                value={content.name}
                onChange={(event) => set({ name: event.target.value })}
              />
            )}
          </FormField>
          <FormField label="Category">
            {(field) => (
              <Select
                {...field}
                value={content.category ?? ""}
                onChange={(event) =>
                  set({
                    category: (event.target.value ||
                      null) as ServiceCategory | null,
                  })
                }
              >
                <option value="">Uncategorized</option>
                {SERVICE_CATEGORIES.map((category) => (
                  <option key={category} value={category}>
                    {CATEGORY_LABELS[category]}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
          <FormField label="Provider">
            {(field) => (
              <Select
                {...field}
                value={content.providerType ?? "in_house"}
                onChange={(event) =>
                  set({
                    providerType: event.target.value as "in_house" | "supplier",
                  })
                }
              >
                <option value="in_house">In-house</option>
                <option value="supplier">Supplier</option>
              </Select>
            )}
          </FormField>
          <FormField label="Event type">
            {(field) => (
              <Select
                {...field}
                value={content.eventType ?? ""}
                onChange={(event) =>
                  set({
                    eventType: (event.target.value || null) as EventType | null,
                  })
                }
              >
                <option value="">No event type</option>
                {EVENT_TYPES.map((eventType) => (
                  <option key={eventType} value={eventType}>
                    {EVENT_TYPE_LABELS[eventType]}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
          <FormField className="full" label="Description">
            {(field) => (
              <Textarea
                {...field}
                maxLength={MAX_CATALOG_TEXT_LENGTH}
                value={content.description}
                onChange={(event) => set({ description: event.target.value })}
              />
            )}
          </FormField>
        </div>
      </section>
      <section className="pes-section">
        <h3>Pricing</h3>
        <PricingFields
          content={content}
          onChange={onChange}
          hideExtraPaxRate
          hideExtraHourRate
        />
      </section>
      <section className="pes-section">
        <h3>Availability</h3>
        <div className="form-grid">
          <NumberField
            label="Available quantity"
            value={content.availableQuantity}
            onChange={(availableQuantity) => set({ availableQuantity })}
          />
          <FormField label="Teams or units" error={errors.availableUnit}>
            {(field) => (
              <Select
                {...field}
                value={unit}
                onChange={(event) =>
                  set({ availableUnit: event.target.value || null })
                }
              >
                <option value="">Not set</option>
                {(!unit || UNIT_OPTIONS.includes(unit)
                  ? UNIT_OPTIONS
                  : [unit, ...UNIT_OPTIONS]
                ).map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
          <div className="full">
            <NumberField
              min={0}
              label="Minimum booking lead time"
              unit="days"
              value={content.minimumLeadDays}
              onChange={(days) => set({ minimumLeadDays: days ?? undefined })}
            />
          </div>
        </div>
      </section>
      <section className="pes-section">
        <h3>Service photos</h3>
        {photos}
      </section>
    </>
  );
}
