import type { PackageContent } from "@event-management/contracts/catalog";
import { MAX_CATALOG_TEXT_LENGTH } from "@event-management/contracts/limits/catalog";
import { FormField, Input, Textarea } from "@event-management/ui";
import {
  centavosToPesos,
  pesosToCentavos,
} from "../../lib/utils/formatting/money";
import { ThumbnailField, type ThumbnailFieldProps } from "./ThumbnailField";
import { EventTypeField } from "./EventTypeField";

export function PackageDetailsFields({
  content,
  onChange,
  privateProposal = false,
  thumbnail,
}: {
  privateProposal?: boolean;
  content: PackageContent;
  onChange: (content: PackageContent) => void;
  thumbnail?: ThumbnailFieldProps;
}) {
  return (
    <div className="form-grid">
      <FormField label="Maximum guests *">
        {(field) => (
          <Input
            {...field}
            required
            type="number"
            min="1"
            max="2147483647"
            step="1"
            value={content.maxGuests || ""}
            onChange={(event) =>
              onChange({ ...content, maxGuests: Number(event.target.value) })
            }
          />
        )}
      </FormField>
      <FormField
        label={
          privateProposal ? "Package price (PHP) *" : "Total price (PHP) *"
        }
      >
        {(field) => (
          <Input
            {...field}
            required
            type="number"
            min="1"
            max="21474836"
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
                  amountMinor: pesosToCentavos(Number(event.target.value)),
                },
              })
            }
          />
        )}
      </FormField>
      <EventTypeField
        allowNull
        options={!privateProposal}
        value={content.eventType ?? null}
        onChange={(v) => onChange({ ...content, eventType: v })}
      />
      <FormField
        className="full"
        label={privateProposal ? "Package description" : "Description"}
        description={
          privateProposal
            ? "Optional. A short introduction for this package."
            : undefined
        }
      >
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
      {thumbnail && <ThumbnailField {...thumbnail} />}
    </div>
  );
}
