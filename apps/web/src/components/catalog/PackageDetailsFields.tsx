import type { ReactNode } from "react";
import type { PackageContent } from "@event-management/contracts/catalog";
import {
  EVENT_TYPE_LABELS,
  EVENT_TYPES,
  type EventType,
} from "@event-management/contracts/catalog-filters";
import { MAX_CATALOG_TEXT_LENGTH } from "@event-management/contracts/limits/catalog";
import {
  FormField,
  Input,
  InputGroup,
  Select,
  Textarea,
} from "@event-management/ui";
import {
  centavosToPesos,
  pesosToCentavos,
} from "../../lib/utils/formatting/money";

export function PackageDetailsFields({
  content,
  onChange,
  privateProposal = false,
  showName = true,
  photos,
}: {
  privateProposal?: boolean;
  /** The setup dialog asks for the name itself. */
  showName?: boolean;
  content: PackageContent;
  onChange: (content: PackageContent) => void;
  photos: ReactNode;
}) {
  return (
    <>
      <section className="pes-section">
        <h3>Basic information</h3>
        <div className="form-grid">
          {showName && (
            <FormField
              label={
                privateProposal ? "Private package name" : "Package name"
              }
            >
              {(field) => (
                <Input
                  {...field}
                  data-editor-name
                  value={content.name}
                  onChange={(event) =>
                    onChange({ ...content, name: event.target.value })
                  }
                />
              )}
            </FormField>
          )}
          <FormField label="Event type">
            {(field) => (
              <Select
                {...field}
                value={content.eventType ?? ""}
                onChange={(event) =>
                  onChange({
                    ...content,
                    eventType: (event.target.value || null) as EventType | null,
                  })
                }
              >
                <option value="">No event type</option>
                {EVENT_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {EVENT_TYPE_LABELS[type]}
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
                onChange={(event) =>
                  onChange({ ...content, description: event.target.value })
                }
              />
            )}
          </FormField>
        </div>
      </section>
      <section className="pes-section">
        <h3>Limits &amp; pricing</h3>
        <div className="form-grid">
          <FormField label="Guests included">
            {(field) => (
              <InputGroup trailing={<span>guests</span>}>
                <Input
                  {...field}
                  variant="plain"
                  type="number"
                  min="1"
                  step="1"
                  value={content.maxGuests || ""}
                  onChange={(event) =>
                    onChange({
                      ...content,
                      maxGuests: Number(event.target.value),
                    })
                  }
                />
              </InputGroup>
            )}
          </FormField>
          <FormField label="Duration">
            {(field) => (
              <InputGroup trailing={<span>hours</span>}>
                <Input
                  {...field}
                  variant="plain"
                  type="number"
                  min="0"
                  step="0.5"
                  value={
                    content.durationMinutes == null
                      ? ""
                      : content.durationMinutes / 60
                  }
                  onChange={(event) =>
                    onChange({
                      ...content,
                      durationMinutes:
                        event.target.value === ""
                          ? null
                          : Math.round(Number(event.target.value) * 60),
                    })
                  }
                />
              </InputGroup>
            )}
          </FormField>
          <FormField
            label={privateProposal ? "Package price" : "Base price"}
          >
            {(field) => (
              <InputGroup leading={<span>₱</span>}>
                <Input
                  {...field}
                  variant="plain"
                  type="number"
                  min="1"
                  step="1"
                  value={
                    content.price.amountMinor
                      ? centavosToPesos(content.price.amountMinor)
                      : ""
                  }
                  onChange={(event) =>
                    onChange({
                      ...content,
                      price: {
                        ...content.price,
                        amountMinor: pesosToCentavos(
                          Number(event.target.value),
                        ),
                      },
                    })
                  }
                />
              </InputGroup>
            )}
          </FormField>
          <FormField label="Required down payment">
            {(field) => (
              <InputGroup leading={<span>₱</span>}>
                <Input
                  {...field}
                  variant="plain"
                  type="number"
                  min="0"
                  step="0.01"
                  value={
                    content.defaultDownPaymentMinor == null
                      ? ""
                      : centavosToPesos(content.defaultDownPaymentMinor)
                  }
                  onChange={(event) =>
                    onChange({
                      ...content,
                      defaultDownPaymentMinor:
                        event.target.value === ""
                          ? null
                          : pesosToCentavos(Number(event.target.value)),
                    })
                  }
                />
              </InputGroup>
            )}
          </FormField>
        </div>
      </section>
      <section className="pes-section">
        <h3>Package photos</h3>
        {photos}
      </section>
    </>
  );
}
