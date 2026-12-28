import assert from "node:assert/strict";
import { test } from "node:test";
import { addedRow, applyPricing, ownRow, standaloneRow, updateToLatest } from "../../src/lib/utils/catalog/package-service-settings.ts";
import type { ServicePricingTerms } from "@event-management/contracts/catalog-service-terms";

const terms: ServicePricingTerms = { pricingMode: "base_excess", rateUnit: null, basePriceMinor: 2500000, includedPax: 50, includedMinutes: 300, extraPaxRateMinor: 50000, extraHourRateMinor: 1000000 };
const rate: ServicePricingTerms = { ...terms, pricingMode: "rate", rateUnit: "pax", basePriceMinor: 30000, includedPax: null, includedMinutes: null, extraPaxRateMinor: null, extraHourRateMinor: null };

test("rows pin versions and keep standalone pricing empty", () => {
  const row = standaloneRow("service", "v1", 0);
  assert.equal(row.useStandaloneConfig, true);
  assert.equal(row.basePriceMinor, null);
  const own = ownRow(row, terms);
  assert.equal(own.extraPaxRateMinor, 50000);
  assert.equal(own.allowExtraHours, true);
  const next = updateToLatest(own, { serviceVersionId: "v2", standalone: rate });
  assert.equal(next.basePriceMinor, 2500000);
  assert.equal(next.serviceVersionId, "v2");
  const converted = updateToLatest(row, { serviceVersionId: "v2", standalone: rate });
  assert.equal(converted.useStandaloneConfig, false);
  assert.equal(converted.includedPax, null);
  assert.equal(converted.allowExtraGuests, true);
  assert.deepEqual(addedRow({ id: "service", serviceVersionId: "v2", standalone: rate }, 0), converted);
  const disabled = applyPricing({ ...own, allowExtraGuests: false }, "pax", terms);
  assert.equal(disabled.extraPaxRateMinor, null);
});
