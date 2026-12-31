import type {
  PackageServiceInput,
  PackageServiceVersion,
  ServicePricingTerms,
} from "@event-management/contracts/catalog-service-terms";
import { Button, Input } from "@event-management/ui";
import {
  applyPricing,
  chargesUnit,
  ownRow,
  pricingTypeOf,
  standaloneRow,
  updateToLatest,
  type PricingType,
} from "../../lib/utils/catalog/package-service-settings";
import {
  serviceTermsExcessLabel,
  serviceTermsPriceLabel,
} from "../../lib/utils/catalog/service-terms";
import { NumberField, PricingFields } from "./PricingFields";

const termsLabel = (terms: ServicePricingTerms) =>
  [serviceTermsPriceLabel(terms), serviceTermsExcessLabel(terms)]
    .filter(Boolean)
    .join(" · ");

/** Price settings of one included service: the service's own, or the package's. */
export function PackageServiceSettings({
  row,
  pinned,
  versionNumber,
  latest,
  errors,
  picked,
  onPick,
  onChange,
}: {
  row: PackageServiceInput;
  /** Terms of the pinned version. Undefined while services are loading. */
  pinned?: ServicePricingTerms;
  versionNumber?: number;
  /** Set when the pinned version is behind. */
  latest?: PackageServiceVersion["latest"];
  errors: Record<string, string>;
  /** The picked pricing type. Two empty units look the same in a row. */
  picked?: PricingType;
  onPick: (type?: PricingType) => void;
  onChange: (row: PackageServiceInput) => void;
}) {
  const type = pricingTypeOf(row, picked);
  const optional = row.addPriceMinor !== 0;
  const own = !row.useStandaloneConfig;
  const guests = own && chargesUnit(type, "pax");
  const hours = own && chargesUnit(type, "hour");
  const rateOnly = pinned?.pricingMode === "rate";

  const shown = new Set([
    "addPriceMinor",
    ...(guests ? ["includedPax"] : []),
    ...(guests && row.allowExtraGuests && row.pricingMode !== "rate"
      ? ["extraPaxRateMinor"]
      : []),
    ...(hours ? ["includedMinutes"] : []),
    ...(hours && row.allowExtraHours && row.pricingMode !== "rate"
      ? ["extraHourRateMinor"]
      : []),
  ]);

  const otherErrors = Object.entries(errors).filter(
    ([field]) => !shown.has(field),
  );

  const replace = (next: PackageServiceInput) => {
    onPick(undefined);
    onChange(next);
  };

  return (
    <>
      <div
        className="pes-service-offer"
        role="group"
        aria-label="Service availability"
      >
        <Button
          variant={optional ? "secondary" : "primary"}
          aria-pressed={!optional}
          onClick={() => onChange({ ...row, addPriceMinor: 0 })}
        >
          Included
        </Button>
        <Button
          variant={optional ? "primary" : "secondary"}
          aria-pressed={optional}
          onClick={() => {
            if (!optional) onChange({ ...row, addPriceMinor: undefined });
          }}
        >
          Optional service
        </Button>
      </div>
      {optional && (
        <NumberField
          money
          label="Price to add"
          value={row.addPriceMinor}
          error={errors.addPriceMinor}
          onChange={(value) =>
            onChange({ ...row, addPriceMinor: value || undefined })
          }
        />
      )}
      <label>
        <Input
          type="checkbox"
          variant="plain"
          checked={row.useStandaloneConfig}
          disabled={!pinned || (own && rateOnly)}
          onChange={(event) =>
            pinned &&
            replace(
              event.target.checked
                ? {
                    ...standaloneRow(
                      row.serviceId,
                      row.serviceVersionId,
                      row.sortOrder,
                    ),
                    addPriceMinor: row.addPriceMinor,
                  }
                : ownRow(row, pinned),
            )
          }
        />{" "}
        Use service’s standalone configuration
      </label>
      {own && rateOnly && (
        <p>This service is Rate only, so it needs its own settings here.</p>
      )}
      {!own && pinned && !latest && (
        <p>Standalone pricing · {termsLabel(pinned)}</p>
      )}
      {own && (
        <PricingFields
          content={{
            pricingMode: row.pricingMode ?? undefined,
            // Base-plus-excess rows store no unit; the form still needs it.
            rateUnit: type === "pax" || type === "hour" ? type : null,
            pricingChoice: type,
            basePriceMinor: row.basePriceMinor,
            includedPax: row.includedPax,
            includedMinutes: row.includedMinutes,
            extraPaxRateMinor: row.extraPaxRateMinor,
            extraHourRateMinor: row.extraHourRateMinor,
          }}
          onChange={(draft) => {
            const next = applyPricing(row, type, draft);

            onPick(next.type);
            onChange(next.row);
          }}
          errors={errors}
          hideExtraPaxRate={!row.allowExtraGuests}
          hideExtraHourRate={!row.allowExtraHours}
          packageCustom
        />
      )}
      {guests && (
        <label>
          <Input
            type="checkbox"
            variant="plain"
            checked={row.allowExtraGuests}
            onChange={(event) =>
              onChange({
                ...row,
                allowExtraGuests: event.target.checked,
                extraPaxRateMinor: null,
              })
            }
          />{" "}
          Let customers add guests
        </label>
      )}
      {hours && (
        <label>
          <Input
            type="checkbox"
            variant="plain"
            checked={row.allowExtraHours}
            onChange={(event) =>
              onChange({
                ...row,
                allowExtraHours: event.target.checked,
                extraHourRateMinor: null,
              })
            }
          />{" "}
          Let customers add hours
        </label>
      )}
      {otherErrors.map(([field, message]) => (
        <p role="alert" key={field}>
          {message}
        </p>
      ))}
      {latest && pinned && (
        <div className="pes-service-update">
          <p>
            {versionNumber ? `Now on v${versionNumber}` : "Now"}:{" "}
            {termsLabel(pinned)}
          </p>
          <p>
            Latest v{latest.versionNumber}: {termsLabel(latest.standalone)}
          </p>
          <Button
            variant="secondary"
            onClick={() => replace(updateToLatest(row, latest))}
          >
            Update to v{latest.versionNumber}
          </Button>
        </div>
      )}
    </>
  );
}
