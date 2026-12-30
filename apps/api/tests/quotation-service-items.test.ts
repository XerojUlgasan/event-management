import assert from "node:assert/strict";
import { test } from "node:test";
import {
  validateQuotationSelection,
  type DailyBasis,
} from "../src/services/quotations/daily-quotation.js";
import type { QuotationItemInput } from "@event-management/contracts/quotations";

const item: QuotationItemInput = {
  id: "00000000-0000-4000-8000-000000000001",
  type: "service",
  serviceId: "00000000-0000-4000-8000-000000000002",
  packageId: null,
  venueId: null,
  part: "item",
  addonId: "00000000-0000-4000-8000-000000000003",
  name: "Extra meal",
  description: null,
  quantity: 2,
  unitPriceMinor: 500,
  fixedPriceMinor: 1000,
  totalHours: null,
  sortOrder: 0,
};

const basis = {
  day: { id: "day" },
  agreed: undefined,
  archivedKeys: new Set(),
  carriedKeys: new Set(),
  items: [item],
  serviceBlockers: new Map(),
} as unknown as DailyBasis;

test("service item must retain its selected quantity and authorized rate", () => {
  assert.equal(validateQuotationSelection(basis, [item]), null);
  assert.ok(validateQuotationSelection(basis, []));
  assert.ok(
    validateQuotationSelection(basis, [
      { ...item, unitPriceMinor: 400, fixedPriceMinor: 800 },
    ]),
  );
  assert.ok(
    validateQuotationSelection(basis, [
      { ...item, quantity: 3, fixedPriceMinor: 1500 },
    ]),
  );
});
