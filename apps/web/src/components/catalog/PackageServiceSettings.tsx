import type { PackageServiceInput, ServicePricingTerms } from "@event-management/contracts/catalog-service-terms";
import { Button } from "@event-management/ui";
import { useState } from "react";
import { applyPricing, ownRow, standaloneRow, updateToLatest } from "../../lib/utils/catalog/package-service-settings";
import { serviceTermsExcessLabel, serviceTermsPriceLabel } from "../../lib/utils/catalog/service-terms";
import { PricingFields, type PricingType, type ServiceDraft } from "./PricingFields";

export function PackageServiceSettings({ row, name, pinned, versionNumber, latest, errors, onChange }: {
  row: PackageServiceInput; name: string; pinned: ServicePricingTerms;
  versionNumber?: number; latest?: { serviceVersionId: string; versionNumber: number; standalone: ServicePricingTerms } | null;
  errors: Record<string, string>; onChange: (row: PackageServiceInput) => void;
}) {
  const unit: PricingType = row.includedPax != null && row.includedMinutes != null ? "both" : row.includedMinutes != null ? "hour" : "pax";
  const [pricingChoice, setPricingChoice] = useState<PricingType>(row.pricingMode === "fixed" ? "fixed" : unit);
  const [draft, setDraft] = useState<ServiceDraft>({ ...row, pricingMode: row.pricingMode ?? "base_excess", rateUnit: row.rateUnit, pricingChoice });
  const set = (next: ServiceDraft) => {
    setDraft(next); setPricingChoice(next.pricingChoice ?? "fixed");
    onChange(applyPricing(row, next.pricingChoice === "hour" ? "hour" : next.pricingChoice === "both" ? "both" : "pax", next));
  };
  const pinnedTerms = row.serviceVersionId === latest?.serviceVersionId ? latest.standalone : pinned;
  return <section className="pes-service-settings" aria-label={`${name} settings`}>
    {row.useStandaloneConfig ? <>
      <label><input type="checkbox" checked disabled /> Use service's standalone configuration</label>
      <p>{serviceTermsPriceLabel(pinnedTerms)}</p>{serviceTermsExcessLabel(pinnedTerms) && <p>{serviceTermsExcessLabel(pinnedTerms)}</p>}
    </> : <>
      <label><input type="checkbox" checked={false} disabled={pinnedTerms.pricingMode === "rate"} onChange={() => onChange(standaloneRow(row.serviceId, row.serviceVersionId, row.sortOrder))} /> Use service's standalone configuration</label>
      {pinnedTerms.pricingMode === "rate" && <small>This service is Rate only, so it needs its own settings here.</small>}
      <PricingFields content={draft} onChange={set} errors={errors} hideExtraPaxRate={!row.allowExtraGuests} hideExtraHourRate={!row.allowExtraHours} showRateIncluded />
      {(draft.pricingMode === "base_excess" && (pricingChoice === "pax" || pricingChoice === "both") || draft.pricingMode === "rate" && draft.rateUnit === "pax") && <label><input type="checkbox" checked={row.allowExtraGuests} onChange={e => onChange({...row,allowExtraGuests:e.target.checked,extraPaxRateMinor:e.target.checked?row.extraPaxRateMinor:null})}/> Let customers add guests</label>}
      {(draft.pricingMode === "base_excess" && (pricingChoice === "hour" || pricingChoice === "both") || draft.pricingMode === "rate" && draft.rateUnit === "hour") && <label><input type="checkbox" checked={row.allowExtraHours} onChange={e => onChange({...row,allowExtraHours:e.target.checked,extraHourRateMinor:e.target.checked?row.extraHourRateMinor:null})}/> Let customers add hours</label>}
    </>}
    {latest && <div><p>v{versionNumber ?? "current"}: {serviceTermsPriceLabel(pinned)}</p><p>v{latest.versionNumber}: {serviceTermsPriceLabel(latest.standalone)}</p><Button variant="secondary" onClick={() => onChange(updateToLatest(row, latest))}>Update to v{latest.versionNumber}</Button></div>}
  </section>;
}
