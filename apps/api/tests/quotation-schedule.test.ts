import assert from "node:assert/strict";
import test from "node:test";
import {
  quotationSchema,
  type QuotationItemInput,
} from "@event-management/contracts/quotations";
import { quotationItemAmount } from "../src/data/quotations/find-quotation.js";

const service: QuotationItemInput = {
  id: "a002ce5d-ecdd-49be-bcdd-051652fa9941",
  type: "service",
  packageId: null,
  venueId: null,
  serviceId: "a002ce5d-ecdd-49be-bcdd-051652fa9942",
  name: "DJ",
  description: null,
  fixedPriceMinor: 500000,
  includedHours: 4,
  hourlyRateMinor: 50000,
  totalHours: 6,
  sortOrder: 0,
};

test("daily prices apply included hours independently and reject unsafe totals", () => {
  assert.equal(quotationItemAmount(service), 600000);
  assert.equal(quotationItemAmount({ ...service, totalHours: 3 }), 500000);
  assert.equal(quotationItemAmount({ ...service, totalHours: null }), null);
  assert.equal(
    quotationItemAmount({
      ...service,
      fixedPriceMinor: Number.MAX_SAFE_INTEGER,
    }),
    null,
  );
});

test("public daily quote rejects obsolete booking-wide event scope", () => {
  const timestamp = "2099-12-20T14:00:00.000Z";
  const quote = {
    id: "a002ce5d-ecdd-49be-bcdd-051652fa9943",
    eventDayId: "a002ce5d-ecdd-49be-bcdd-051652fa9944",
    version: 1,
    currency: "PHP",
    status: "sent",
    terms: null,
    previousQuotationId: null,
    revisionReason: null,
    createdAt: timestamp,
    updatedAt: timestamp,
    sentAt: timestamp,
    supersededAt: null,
    items: [{ ...service, amountMinor: 600000 }],
    totalAmountMinor: 600000,
  };
  assert.equal(quotationSchema.safeParse(quote).success, true);
  assert.equal(
    quotationSchema.safeParse({ ...quote, scope: { days: [] } }).success,
    false,
  );
});
